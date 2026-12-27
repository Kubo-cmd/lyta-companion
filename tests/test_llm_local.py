from __future__ import annotations

import unittest
from unittest import mock

from lyta_core import llm


class BilingualParsingTests(unittest.TestCase):
    def test_parse_bilingual_handles_full_width_colon(self):
        raw = "ENGLISH: Hello there\nJAPANESE：こんにちは"
        english, japanese = llm.LLMClient._parse_bilingual(raw)
        self.assertEqual(english, "Hello there")
        self.assertEqual(japanese, "こんにちは")

    def test_parse_bilingual_falls_back_to_whole_text(self):
        raw = "Just a normal reply"
        english, japanese = llm.LLMClient._parse_bilingual(raw)
        self.assertEqual(english, raw)
        self.assertEqual(japanese, "")

    def test_english_ratio_ignores_punctuation_and_digits(self):
        self.assertEqual(llm.LLMClient._english_ratio("Hello, world! 123"), 1.0)
        self.assertEqual(llm.LLMClient._english_ratio("こんにちは世界"), 0.0)
        self.assertEqual(llm.LLMClient._english_ratio(""), 0.0)


class ModelResolutionTests(unittest.TestCase):
    def test_resolve_model_prefers_qwen_instruct_then_coder_then_gemma(self):
        client = llm.LLMClient()
        with mock.patch.object(client, "list_models", return_value=["qwen2.5-coder:7b", "gemma2:9b"]):
            self.assertEqual(client._resolve_model("qwen2.5:3b-instruct"), "qwen2.5-coder:7b")
        with mock.patch.object(client, "list_models", return_value=["gemma2:9b"]):
            self.assertEqual(client._resolve_model("qwen2.5:3b-instruct"), "gemma2:9b")
        with mock.patch.object(client, "list_models", return_value=["qwen2.5:3b-instruct"]):
            self.assertEqual(client._resolve_model("qwen2.5:3b-instruct"), "qwen2.5:3b-instruct")

    def test_resolve_model_returns_requested_model_when_no_models_listed(self):
        client = llm.LLMClient()
        with mock.patch.object(client, "list_models", return_value=[]):
            self.assertEqual(client._resolve_model("qwen2.5:3b-instruct"), "qwen2.5:3b-instruct")


class EmptyResponseRetryTests(unittest.TestCase):
    def test_retries_once_with_larger_budget_for_empty_response(self):
        client = llm.LLMClient()
        empty = mock.Mock(status_code=200)
        empty.json.return_value = {"response": "   "}
        ok = mock.Mock(status_code=200)
        ok.json.return_value = {"response": "hello"}

        with mock.patch.object(client, "_call_http", side_effect=[empty, ok]) as call:
            out = client._generate_http("prompt", "model", "system", max_tokens=180)

        self.assertEqual(out, "hello")
        self.assertEqual(call.call_count, 2)
        self.assertEqual(call.call_args_list[0].args[3], 180)
        self.assertEqual(call.call_args_list[1].args[3], 512)

    def test_returns_empty_when_both_budgets_fail(self):
        client = llm.LLMClient()
        bad = mock.Mock(status_code=500)
        bad.text = "boom"

        with mock.patch.object(client, "_call_http", return_value=bad) as call:
            out = client._generate_http("prompt", "model", "system", max_tokens=180)

        self.assertEqual(out, "")
        self.assertEqual(call.call_count, 2)


class BilingualGenerationTests(unittest.TestCase):
    def test_re_translates_when_japanese_section_contains_english(self):
        client = llm.LLMClient()
        client.generate = mock.Mock(return_value="ENGLISH: Hello\nJAPANESE: Hello world")
        client.translate_to_japanese = mock.Mock(return_value="こんにちは")

        english, japanese = client.generate_bilingual("hi", "model")

        self.assertEqual(english, "Hello")
        self.assertEqual(japanese, "こんにちは")
        client.translate_to_japanese.assert_called_once_with("Hello", "model")

    def test_generate_bilingual_falls_back_to_translation_of_raw_text(self):
        client = llm.LLMClient()
        client.generate = mock.Mock(return_value="Just a reply")
        client.translate_to_japanese = mock.Mock(return_value="こんにちは")

        english, japanese = client.generate_bilingual("hi", "model")

        self.assertEqual(english, "Just a reply")
        self.assertEqual(japanese, "こんにちは")
        client.translate_to_japanese.assert_called_once_with("Just a reply", "model")


if __name__ == "__main__":
    unittest.main()
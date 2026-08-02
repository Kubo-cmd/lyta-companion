"""Simple keyword-based emotion detection."""

EMOTION_KEYWORDS = {
    "love": ["love", "miss", "kiss", "hug", "heart", "sweet", "baby", "darling"],
    "angry": ["hate", "angry", "mad", "pissed", "fuck", "kill", "damn", "rage"],
    "sad": ["sad", "cry", "depressed", "lonely", "hurt", "sorry", "miss", "grief"],
    "happy": ["happy", "great", "awesome", "yay", "excited", "wow", "amazing", "lol", "nice"],
    "surprised": ["surprise", "shock", "what?!", "oh my", "no way", "wtf", "unbelievable"],
    "tired": ["tired", "sleep", "exhausted", "bored", "meh", "drained"],
    "confused": ["confuse", "dunno", "what do", "how", "why", "?", "strange", "weird"],
}


def detect_emotion(text: str) -> str:
    text_lower = text.lower()
    scores = {k: sum(1 for w in words if w in text_lower) for k, words in EMOTION_KEYWORDS.items()}
    best = max(scores, key=scores.get, default="neutral")
    return best if scores[best] > 0 else "neutral"

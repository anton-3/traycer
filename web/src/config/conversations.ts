/**
 * Line templates for the table conversations. {food} is replaced with the food
 * name. These are stand-ins for generated dialogue: the plan is to produce the
 * lines with an LLM and voice them with ElevenLabs.
 */
export const CONVERSATION_LINES = {
  disliked: [
    "I couldn't finish the {food}. The portion is way too big.",
    'The {food} tasted kind of bland today.',
    'Honestly, I only took the {food} out of habit.',
    'Is it just me, or did the {food} come out cold?',
    "I'm leaving half the {food} again. Every time.",
  ],
  // Phrased to read correctly for both singular and plural food names.
  liked: [
    'The {food} really hit the spot today.',
    "I'd go back for more {food}.",
    'Cleaned my plate. Loved the {food}.',
    'They should serve the {food} more often.',
  ],
  nothing: ["I wasn't that hungry, so I skipped most of the line."],
}

/** A diner who eats less than this fraction of an item complains about it. */
export const DISLIKE_THRESHOLD = 0.65

/**
 * The speaker format the narrating LLM is asked to use, so the chat view can draw narration as prose and every
 * spoken line as a bubble with that speaker's emotion portrait. SillyTavern keeps the raw text.
 */
export const SPEAKER_FORMAT_PROMPT = [
  '[Format: write narration as plain prose. Put every spoken line on its own line, starting with the speaker tag [Name|emotion], then the words in quotes,',
  'e.g. [Mira|worried] "Are you hurt?" Use the name the narration uses for the speaker (a stranger can be [Hooded woman|wary]).',
  'For thoughts use [Name|emotion|think], for shouting [Name|emotion|shout], for whispers [Name|emotion|whisper]. Never tag the narration itself.]',
].join(' ');

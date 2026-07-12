/** inputTypes whose insertions are the user's own keystrokes.
 *  insertCompositionText covers IME commits; insertReplacementText covers
 *  autocorrect/spellcheck rewrites of the user's own typing. */
const TYPED_INPUT_TYPES = new Set([
  "insertText",
  "insertLineBreak",
  "insertParagraph",
  "insertCompositionText",
  "insertReplacementText",
]);

export type InsertAttribution = "typed" | "pasted" | "undo" | "redo";

/** Map a `beforeinput` inputType to how its INSERTED text is attributed.
 *  Deletions carry no insertion and are handled by the tracker directly.
 *  Conservative: anything unrecognized is "pasted", never "typed". */
export function attributeInsertion(inputType: string): InsertAttribution {
  if (TYPED_INPUT_TYPES.has(inputType)) return "typed";
  if (inputType === "historyUndo") return "undo";
  if (inputType === "historyRedo") return "redo";
  return "pasted";
}

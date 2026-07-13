import assert from "node:assert/strict";
import test from "node:test";
import { attributeInsertion } from "./inputAttribution";

test("typing-shaped inputTypes attribute as typed", () => {
  for (const t of [
    "insertText",
    "insertLineBreak",
    "insertParagraph",
    "insertCompositionText",
    "insertReplacementText",
  ]) {
    assert.equal(attributeInsertion(t), "typed", t);
  }
});

test("history inputTypes attribute as undo/redo", () => {
  assert.equal(attributeInsertion("historyUndo"), "undo");
  assert.equal(attributeInsertion("historyRedo"), "redo");
});

test("paste, drop, and anything unrecognized attribute as pasted (conservative)", () => {
  for (const t of [
    "insertFromPaste",
    "insertFromDrop",
    "insertFromYank",
    "insertTranspose",
    "someFutureInputType",
    "",
  ]) {
    assert.equal(attributeInsertion(t), "pasted", t);
  }
});

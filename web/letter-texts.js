// Wording of the documents set as letters in the fire brigade's own layout,
// shared with the code that issues them.
export const letterTitles = { 0: "Rechnung", 1: "Rechnung", 12: "Spendenbestätigung", 13: "Zahlungserinnerung", 14: "Dürfen wir wieder auf Sie zählen?" };
// The line a document carries when it replaces an earlier original.
export const replacementNote = (letter, previous, reason, language = "en") =>
  (letter || language === "de" ? "Ersetzt Nr. " : "Replacement for receipt ") + previous + " · " + reason;

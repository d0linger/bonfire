// What the screen says when a letter cannot be set. These live apart from
// letter.js, whose fixed German document text the interface catalogue leaves
// out, so that the catalogue collects them and they read in German.
export const letterErrors = {
  typeface: () => Error("The letter typeface could not be loaded."),
  wide: () => Error("A line of the letter is wider than the page."),
  heading: () => Error("The heading is too long for one line next to the number."),
  row: () => Error("A table row exceeds the page height."),
  logo: () => Error("The organization logo is not a PNG image."),
  sender: () => Error("The organization's name and address do not fit above the recipient."),
  address: () => Error("The recipient address exceeds the address window. Check its length and line breaks."),
};

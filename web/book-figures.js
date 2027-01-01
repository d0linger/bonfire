// The server's way to the figures the pages show: it hands over the entries of its books, and what a closing approved of
// them, and reads what both add up to (server/book_figures.go).
import { readFileSync } from "node:fs";
import { checkedFigures, rules } from "./balances.js";

const books = JSON.parse(readFileSync(0, "utf8"));
process.stdout.write(JSON.stringify({
  Rules: rules,
  Books: books.map(({ General, Accounts, Rows, Approved }) => ({
    Figures: checkedFigures({ General, Accounts }, Rows),
    Approved: Approved && checkedFigures({ General, Accounts: Approved.Accounts }, Approved.Rows),
  })),
}));

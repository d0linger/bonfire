package main

import (
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The words of a booking search. Every word has to be found, in any field of
// the booking and in any order. Beside its own text a word can mean:
//
//	87,50  1.234,56  87,-   the amount
//	>500  <=20              a larger or a smaller amount
//	12.3.  12.03.2041       the date, also 12/03/2041, 2041-03-12 and 3.2041
//	57                      a whole number: the receipt or reference number,
//	                        whole euros, or that number in a text, never some
//	                        digits of a longer one. A dot or a comma sets
//	                        numbers apart, as in a date or in "receipts
//	                        71,72": rather one hit too many than a receipt
//	                        that is not found
//	2041                    beside another word the year as well
//
// web/booking-search.js searches a journal by the same rules, and
// tests/search-vectors.json holds both to them.
type searchWord struct {
	text   string
	number bool // only digits
	year   bool
	amount func(int64) bool
	date   func(string) bool
}

// searchBooking is a booking as the search reads it, its texts resolved to
// what its details show, or a contact with its name, group and address.
type searchBooking struct {
	Label, Date                                                     string
	Amount                                                          *int64
	Category, Payer, Issuer, Contact, Bar, Reference, Receipt, Note string
	Group, Address                                                  string
}

// searchFound names a field a word was found in, with its text.
type searchFound struct {
	Field, Text string
}

var (
	searchedAmount = regexp.MustCompile(`^([<>]=?|[≤≥]?)[-−–]?(?:€|eur)?(.*?)(?:€|eur)?$`)
	// Plain, or with its thousands set apart by dots or commas; "12,-" is whole euros.
	writtenAmounts = []*regexp.Regexp{
		regexp.MustCompile(`^(\d{1,10})(?:[,.](\d{1,2}|[-–—]{1,2}))?$`),
		regexp.MustCompile(`^([1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}|[-–—]{1,2}))?$`),
		regexp.MustCompile(`^([1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d{1,2}|[-–—]{1,2}))?$`),
	}
	searchedISODate = regexp.MustCompile(`^(\d{4})-(\d{2})(?:-(\d{2}))?$`)
	searchedMonth   = regexp.MustCompile(`^(\d{1,2})[./](\d{4})$`)
	searchedDay     = regexp.MustCompile(`^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2})?)?$`)
)

// writtenAmount reads one amount as people write it, in cents.
func writtenAmount(text string) (int64, bool) {
	for _, form := range writtenAmounts {
		m := form.FindStringSubmatch(text)
		if m == nil {
			continue
		}
		digits := strings.NewReplacer(".", "", ",", "").Replace(m[1])
		if len(digits) > 10 {
			return 0, false
		}
		part := m[2]
		if part == "" || part[0] < '0' || part[0] > '9' {
			part = "00"
		} else if len(part) == 1 {
			part += "0"
		}
		cents, err := strconv.ParseInt(digits+part, 10, 64)
		return cents, err == nil
	}
	return 0, false
}

func amountRule(word string) func(int64) bool {
	m := searchedAmount.FindStringSubmatch(word)
	if m == nil {
		return nil
	}
	cents, ok := writtenAmount(m[2])
	if !ok {
		return nil
	}
	switch m[1] {
	case ">":
		return func(n int64) bool { return n > cents }
	case "<":
		return func(n int64) bool { return n < cents }
	case ">=", "≥":
		return func(n int64) bool { return n >= cents }
	case "<=", "≤":
		return func(n int64) bool { return n <= cents }
	}
	return func(n int64) bool { return n == cents }
}

func dateRule(word string) func(string) bool {
	var year, month, day string
	if m := searchedISODate.FindStringSubmatch(word); m != nil {
		year, month, day = m[1], m[2], m[3]
	} else if m := searchedMonth.FindStringSubmatch(word); m != nil {
		month, year = m[1], m[2]
	} else if m := searchedDay.FindStringSubmatch(word); m != nil {
		day, month, year = m[1], m[2], m[3]
	} else {
		return nil
	}
	if n, err := strconv.Atoi(month); err != nil || n < 1 || n > 12 {
		return nil
	}
	if n, err := strconv.Atoi("0" + day); err != nil || n > 31 {
		return nil
	}
	two := func(s string) string { return ("0" + s)[len(s)-1:] }
	if len(year) == 2 {
		year = "20" + year
	}
	rest := "-" + two(month)
	if day != "" {
		rest += "-" + two(day)
	}
	return func(date string) bool {
		return len(date) == len("2041-03-12") && strings.HasPrefix(date, year) && strings.HasPrefix(date[4:], rest)
	}
}

// lowered is a text as it is compared: in lower case, letter by letter, with
// one sigma for both forms, as web/booking-search.js writes it.
func lowered(text string) string { return strings.ReplaceAll(strings.ToLower(text), "ς", "σ") }

func searchWords(query string) []searchWord {
	words := strings.Fields(lowered(query))
	// The sign of a copied amount stands for itself: "€ 87,50" is one amount.
	var said []string
	for _, word := range words {
		if word != "€" && word != "eur" {
			said = append(said, word)
		}
	}
	if said == nil {
		said = words
	}
	out := make([]searchWord, len(said))
	for i, word := range said {
		number := strings.Trim(word, "0123456789") == ""
		out[i] = searchWord{text: word, number: number, year: number && len(word) == 4 && len(said) > 1, amount: amountRule(word), date: dateRule(word)}
	}
	return out
}

// in gives where a lowered text holds the word, a number only as a
// whole; -1 when it does not.
func (w searchWord) in(text string) int {
	digit := func(i int) bool { return i >= 0 && i < len(text) && text[i] >= '0' && text[i] <= '9' }
	for from := 0; ; {
		at := strings.Index(text[from:], w.text)
		if at < 0 {
			return -1
		}
		at += from
		if !w.number || !digit(at-1) && !digit(at+len(w.text)) {
			return at
		}
		from = at + 1
	}
}

// excerpt cuts a long text, such as a note, to the part around a character.
func excerpt(text string, at int) string {
	const around = 60
	runes := []rune(text)
	if len(runes) <= 2*around {
		return text
	}
	from, to := max(0, min(at-around, len(runes)-2*around)), min(len(runes), max(at+around, 2*around))
	out := strings.TrimSpace(string(runes[from:to]))
	if from > 0 {
		out = "… " + out
	}
	if to < len(runes) {
		out += " …"
	}
	return out
}

// find tells whether every word is found in a booking, and names the fields
// they were found in that a hit does not show: neither its description, its
// date nor its amount.
func (b searchBooking) find(words []searchWord) ([]searchFound, bool) {
	texts := []searchFound{{"Label", b.Label}, {"Category", b.Category}, {"Payer", b.Payer}, {"Issuer", b.Issuer},
		{"Contact", b.Contact}, {"Bar", b.Bar}, {"Reference", b.Reference}, {"Receipt", b.Receipt}, {"Note", b.Note}, {"Group", b.Group}, {"Address", b.Address}}
	lower := make([]string, len(texts))
	for i, t := range texts {
		lower[i] = lowered(t.Text)
	}
	var found []searchFound
	named := make([]bool, len(texts))
next:
	for _, word := range words {
		if word.amount != nil && b.Amount != nil && word.amount(*b.Amount) || word.date != nil && word.date(b.Date) ||
			word.year && strings.HasPrefix(b.Date, word.text+"-") {
			continue
		}
		for i, text := range lower {
			at := word.in(text)
			if at < 0 {
				continue
			}
			if i > 0 && !named[i] {
				found, named[i] = append(found, searchFound{texts[i].Field, excerpt(texts[i].Text, utf8.RuneCountInString(text[:at]))}), true
			}
			continue next
		}
		return nil, false
	}
	return found, true
}

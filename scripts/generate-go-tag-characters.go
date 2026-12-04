//go:build ignore

// Run from the json-toolbox root to refresh the character class used by the Go converter.
package main

import (
	"fmt"
	"os"
	"strings"
	"unicode"
)

func main() {
	if unicode.Version != "15.0.0" {
		panic("use a Go toolchain with Unicode 15.0.0 to preserve the converter's compatibility baseline")
	}
	// Match encoding/json.isValidTag in the Go standard library.
	valid := func(r rune) bool {
		return unicode.IsLetter(r) || unicode.IsDigit(r) || strings.ContainsRune("!#$%&()*+-./:;<=>?@[]^_{|}~ ", r)
	}
	var source strings.Builder
	fmt.Fprintf(&source, "// Generated from Go encoding/json tag rules and Unicode %s.\n", unicode.Version)
	source.WriteString("// Regenerate with: go run scripts/generate-go-tag-characters.go\n")
	source.WriteString("export const invalidGoJSONTagCharacter = /[^")
	for r := rune(0); r <= unicode.MaxRune; r++ {
		if !valid(r) {
			continue
		}
		start := r
		for r < unicode.MaxRune && valid(r+1) {
			r++
		}
		fmt.Fprintf(&source, "\\u{%x}", start)
		if start != r {
			fmt.Fprintf(&source, "-\\u{%x}", r)
		}
	}
	source.WriteString("]/u;\n")
	if err := os.WriteFile("src/components/utils/convert/goJsonTagCharacters.ts", []byte(source.String()), 0644); err != nil {
		panic(err)
	}
}

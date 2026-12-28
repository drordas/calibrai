export interface JsonSyntaxError {
  line: number; // 1-based
  column: number; // 1-based
  message: string;
}

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}

function parseNativeJsonError(text: string, err: unknown): JsonSyntaxError | null {
  const raw = err instanceof Error ? err.message : String(err);
  // Firefox / newer V8: "... at line L column C"
  const lcMatch = raw.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lcMatch) {
    return {
      line: parseInt(lcMatch[1], 10),
      column: parseInt(lcMatch[2], 10),
      message: raw.replace(/\s*\(line \d+ column \d+\).*$/i, "").trim() || "Error de sintaxis JSON",
    };
  }
  // Older V8: "... at position N"
  const posMatch = raw.match(/position\s+(\d+)/i);
  if (posMatch) {
    const pos = parseInt(posMatch[1], 10);
    const { line, column } = offsetToLineCol(text, pos);
    return {
      line,
      column,
      message: raw.replace(/\s*in JSON at position \d+.*$/i, "").trim() || "Error de sintaxis JSON",
    };
  }
  const { line, column } = offsetToLineCol(text, text.length);
  return { line, column, message: raw || "Error de sintaxis JSON" };
}

/**
 * Finds all common JSON syntax errors (not just the first one that stops JSON.parse).
 * Falls back to JSON.parse's error position when an uncommon syntax issue is detected.
 */
export function findJsonSyntaxErrors(text: string): JsonSyntaxError[] {
  if (!text || !text.trim()) return [];

  // Fast path: valid JSON has zero errors
  try {
    JSON.parse(text);
    return [];
  } catch (nativeErr) {
    const errors: JsonSyntaxError[] = [];
    const seen = new Set<string>();
    const addError = (offset: number, message: string) => {
      const { line, column } = offsetToLineCol(text, offset);
      const key = `${line}:${message}`;
      if (!seen.has(key)) {
        seen.add(key);
        errors.push({ line, column, message });
      }
    };

    const len = text.length;
    const stack: Array<{ char: "{" | "["; offset: number }> = [];
    let i = 0;

    // Helper: peek next non-whitespace char index
    const nextNonWs = (from: number): number => {
      let j = from;
      while (j < len && (text[j] === " " || text[j] === "\t" || text[j] === "\r" || text[j] === "\n")) {
        j++;
      }
      return j;
    };

    // Helper: track previous significant token (non-whitespace)
    let prevSigChar = "";
    let prevSigOffset = -1;

    while (i < len) {
      const ch = text[i];

      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        i++;
        continue;
      }

      // String literal
      if (ch === '"') {
        const start = i;
        i++;
        let closed = false;
        while (i < len) {
          const sCh = text[i];
          if (sCh === "\\") {
            i += 2;
            continue;
          }
          if (sCh === '"') {
            closed = true;
            i++;
            break;
          }
          if (sCh === "\n") {
            break;
          }
          i++;
        }
        if (!closed) {
          addError(start, "Cadena de texto sin cerrar");
        }
        prevSigChar = '"';
        prevSigOffset = start;
        continue;
      }

      if (ch === "{" || ch === "[") {
        stack.push({ char: ch, offset: i });
        prevSigChar = ch;
        prevSigOffset = i;
        i++;
        continue;
      }

      if (ch === "}" || ch === "]") {
        // Trailing comma before closing brace/bracket
        if (prevSigChar === ",") {
          addError(prevSigOffset, `Coma final innecesaria antes de "${ch}"`);
        }
        const expected = ch === "}" ? "{" : "[";
        if (stack.length === 0) {
          addError(i, `Cierre "${ch}" sin apertura correspondiente`);
        } else {
          const top = stack[stack.length - 1];
          if (top.char !== expected) {
            addError(i, `Se esperaba "${top.char === "{" ? "}" : "]"}" pero se encontró "${ch}"`);
          } else {
            stack.pop();
          }
        }
        prevSigChar = ch;
        prevSigOffset = i;
        i++;
        continue;
      }

      if (ch === ",") {
        if (prevSigChar === "," || prevSigChar === "{" || prevSigChar === "[" || prevSigChar === "") {
          addError(i, "Coma duplicada o fuera de lugar");
        } else {
          const nextIdx = nextNonWs(i + 1);
          if (nextIdx >= len) {
            addError(i, "Coma final inesperada al terminar el JSON");
          }
        }
        prevSigChar = ",";
        prevSigOffset = i;
        i++;
        continue;
      }

      // Track any other significant char
      prevSigChar = ch;
      prevSigOffset = i;
      i++;
    }

    for (const unclosed of stack) {
      addError(
        unclosed.offset,
        `Llave o corchete "${unclosed.char}" sin cerrar`
      );
    }

    if (errors.length === 0) {
      const fallback = parseNativeJsonError(text, nativeErr);
      if (fallback) errors.push(fallback);
    }

    return errors.sort((a, b) => a.line - b.line || a.column - b.column);
  }
}

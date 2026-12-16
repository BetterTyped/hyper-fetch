/** A message of the protobuf text format: every field by name, with the values it was given, in order */
export type TextprotoMessage = { [field: string]: TextprotoValue[] };

export type TextprotoValue = string | number | TextprotoMessage;

const tokenPattern = /\s+|#[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[{}[\]<>:,;]|[^\s{}[\]<>:,;"'#]+/gy;

const tokenize = (text: string) => {
  const tokens: string[] = [];
  tokenPattern.lastIndex = 0;
  while (tokenPattern.lastIndex < text.length) {
    const start = tokenPattern.lastIndex;
    const match = tokenPattern.exec(text);
    if (!match) {
      throw new Error(`Unexpected character at offset ${start}`);
    }
    if (!/^\s|^#/.test(match[0])) {
      tokens.push(match[0]);
    }
  }
  return tokens;
};

const unquote = (token: string) =>
  token.slice(1, -1).replaceAll(/\\(.)/g, (_, char: string) => ({ n: "\n", t: "\t", r: "\r" })[char] ?? char);

/**
 * Parses the protobuf text format TrailBase writes its config in (`traildepot/config.textproto`). It reads fields,
 * nested messages, lists and repeated fields, and keeps every scalar that is not a string as its text, such as `CREATE`
 * or `true`. It checks nothing against the config's proto schema.
 */
export const parseTextproto = (text: string): TextprotoMessage => {
  const tokens = tokenize(text);
  let position = 0;
  const peek = () => tokens[position];
  const next = () => {
    if (position >= tokens.length) {
      throw new Error("Unexpected end of the file");
    }
    position += 1;
    return tokens[position - 1];
  };

  const parseScalar = (token: string): TextprotoValue => {
    if (token.startsWith('"') || token.startsWith("'")) {
      // Adjacent strings are joined, as in the text format
      let value = unquote(token);
      while (peek()?.startsWith('"') || peek()?.startsWith("'")) {
        value += unquote(next());
      }
      return value;
    }
    const number = Number(token);
    return Number.isNaN(number) ? token : number;
  };

  const parseValue = (): TextprotoValue => {
    const token = next();
    if (token === "{" || token === "<") {
      return parseMessage(token === "{" ? "}" : ">");
    }
    return parseScalar(token);
  };

  const parseMessage = (end?: string): TextprotoMessage => {
    const message: TextprotoMessage = Object.create(null);
    while (position < tokens.length && peek() !== end) {
      const field = next();
      if (peek() === ":") {
        next();
      }
      const values: TextprotoValue[] = [];
      if (peek() === "[") {
        next();
        while (peek() !== "]") {
          values.push(parseValue());
          if (peek() === ",") {
            next();
          }
        }
        next();
      } else {
        values.push(parseValue());
      }
      message[field] = [...(message[field] ?? []), ...values];
      if (peek() === "," || peek() === ";") {
        next();
      }
    }
    if (end) {
      if (peek() !== end) {
        throw new Error(`Expected "${end}" before the end of the file`);
      }
      next();
    }
    return message;
  };

  return parseMessage();
};

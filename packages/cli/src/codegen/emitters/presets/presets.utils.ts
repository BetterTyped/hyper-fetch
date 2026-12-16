import * as lodash from "lodash";

/** A key that can stay unquoted in an object type or literal */
const identifier = /^[A-Za-z_$][\w$]*$/;

/** An object key as TypeScript accepts it: bare when it is an identifier, quoted otherwise */
export const printKey = (name: string) => (identifier.test(name) ? name : JSON.stringify(name));

/**
 * A key of an object literal. `__proto__: value`, quoted or not, sets the object's prototype instead of a property, so
 * that one name is written as a computed key.
 */
export const printLiteralKey = (name: string) => (name === "__proto__" ? `["__proto__"]` : printKey(name));

/**
 * The PascalCase name of a table or enum, for the types printed from it: `post_titles` becomes `PostTitles`, and
 * `auth.factor_type` becomes `AuthFactorType`. A name that would start with a digit starts with `_`.
 */
export const toTypeName = (name: string) => {
  const pascal = lodash.upperFirst(lodash.camelCase(name));
  return /^\d/.test(pascal) ? `_${pascal}` : pascal || "_";
};

/** A TSDoc comment, or nothing without text. `*\/` in the text would end the comment, so it is broken up. */
export const printDoc = (text: string | undefined, indent = "") => {
  if (!text?.trim()) {
    return "";
  }
  const lines = text
    .trim()
    .replaceAll("*/", String.raw`*\/`)
    .split(/\r?\n/);
  if (lines.length === 1) {
    return `${indent}/** ${lines[0]} */\n`;
  }
  return `${indent}/**\n${lines.map((line) => `${indent} * ${line}`.trimEnd()).join("\n")}\n${indent} */\n`;
};

/** Whether a name matches a pattern, where `*` stands for any characters and `?` for one */
export const matchesGlob = (name: string, pattern: string) => {
  const source = pattern
    .replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`)
    .replaceAll("*", ".*")
    .replaceAll("?", ".");
  return new RegExp(`^${source}$`).test(name);
};

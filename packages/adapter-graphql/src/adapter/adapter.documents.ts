import type { DocumentNode, OperationDefinitionNode } from "graphql";
import { print, parse } from "graphql";

import type { GraphQlEndpointType } from "./adapter.types";

/**
 * What the adapter reads from a document. A request, each of its clones and each of its calls ask for it, so it is
 * read from the document once and kept.
 */
type DocumentInfo = {
  /** Name of the first operation, sent as `operationName` */
  operationName: string | undefined;
  /** Kind of the first operation - nothing for a document which does not parse or has no operation */
  operationType: OperationDefinitionNode["operation"] | undefined;
  /** Readable name - the operation name, the first selected field or the fallback */
  name: string;
  /** Text sent as `query`. A syntax tree is printed when it is first needed. */
  text: string | undefined;
  /** Fingerprint of the text, created when it is first needed */
  hash: string | undefined;
};

/**
 * Documents written as strings are kept by their text. An application has a fixed set of them, but they can also be
 * built from user input, so the oldest ones are forgotten above this number.
 */
const stringDocumentsLimit = 1000;
const stringDocuments = new Map<string, DocumentInfo>();
/** Syntax trees (`gql`, typed documents) are created once and kept for as long as the document itself */
const nodeDocuments = new WeakMap<DocumentNode, DocumentInfo>();

const findOperation = (ast: DocumentNode) => {
  return ast.definitions.find((def): def is OperationDefinitionNode => def.kind === "OperationDefinition");
};

const parseDocument = (document: string): DocumentNode | undefined => {
  try {
    return parse(document);
  } catch {
    // The server reports an invalid document, the name and the operationName are only a best effort
    return undefined;
  }
};

const getOperationLabel = (operation: OperationDefinitionNode | undefined): string | undefined => {
  if (operation) {
    if (operation.name?.value) {
      return operation.name.value;
    }

    const selection = operation.selectionSet.selections[0];
    if (selection?.kind === "Field") {
      return selection.name.value;
    }
    if (selection?.kind === "InlineFragment" && selection.typeCondition) {
      return selection.typeCondition.name.value;
    }
  }

  return undefined;
};

const getDocumentName = (document: GraphQlEndpointType, operation: OperationDefinitionNode | undefined): string => {
  const label = getOperationLabel(operation);

  if (label) {
    return label;
  }

  if (typeof document !== "string") {
    return "graphql-request";
  }

  // Fallback for invalid gql queries or something else
  const clearedQuery = document
    .replace(/(query|mutation|subscription)/, "")
    .replaceAll(/[{}().,:]/g, " ")
    .trim();
  const [fallbackName] = clearedQuery.split(" ");

  return fallbackName || "graphql-request";
};

const createDocumentInfo = (document: GraphQlEndpointType): DocumentInfo => {
  const isText = typeof document === "string";
  const ast = isText ? parseDocument(document) : document;
  const operation = ast ? findOperation(ast) : undefined;

  return {
    operationName: operation?.name?.value,
    operationType: operation?.operation,
    name: getDocumentName(document, operation),
    text: isText ? document : undefined,
    hash: undefined,
  };
};

/** What is known about the document - read from it only when it is seen for the first time */
export const getDocumentInfo = (document: GraphQlEndpointType): DocumentInfo => {
  if (typeof document !== "string") {
    // Anything else than a syntax tree can't be kept - it is read the way an unknown document is
    if (typeof document !== "object" || document === null) {
      return createDocumentInfo(document);
    }
    let info = nodeDocuments.get(document);
    if (!info) {
      info = createDocumentInfo(document);
      nodeDocuments.set(document, info);
    }
    return info;
  }

  const known = stringDocuments.get(document);
  if (known) {
    return known;
  }

  const info = createDocumentInfo(document);
  if (stringDocuments.size >= stringDocumentsLimit) {
    // Maps keep the order of insertion - the first key is the oldest document
    const [oldest] = stringDocuments.keys();
    stringDocuments.delete(oldest);
  }
  stringDocuments.set(document, info);
  return info;
};

/** Text of the document sent as `query` - printing a syntax tree is the costly part, so it is done once */
export const getDocumentText = (document: GraphQlEndpointType): string => {
  if (typeof document === "string") {
    return document;
  }

  const info = getDocumentInfo(document);
  if (info.text === undefined) {
    info.text = print(document);
  }
  return info.text;
};

/** FNV-1a - a short and stable fingerprint of a text */
const hashText = (text: string): string => {
  let hash = 2_166_136_261; // FNV offset basis
  for (let index = 0; index < text.length; index += 1) {
    // Code units, not code points - the loop walks every UTF-16 unit once
    // eslint-disable-next-line unicorn/prefer-code-point
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619); // FNV prime
  }
  // `>>> 0` reads the 32 bits as unsigned, `Math.trunc` would keep the sign
  // eslint-disable-next-line unicorn/prefer-math-trunc
  return (hash >>> 0).toString(36);
};

/** Fingerprint of the document text sent as `query`. Documents with other selections get other fingerprints. */
export const getDocumentHash = (document: GraphQlEndpointType): string => {
  const info = getDocumentInfo(document);
  if (info.hash === undefined) {
    info.hash = hashText(getDocumentText(document));
  }
  return info.hash;
};

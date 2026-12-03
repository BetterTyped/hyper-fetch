import type { CollectionReference, DocumentReference, Firestore } from "firebase-admin/firestore";

export const getRef = (db: Firestore, fullUrl: string) => {
  const withoutSurroundingSlashes = fullUrl.replace(/^\/|\/$/g, "");
  const urlParts = withoutSurroundingSlashes.split("/").map((element, index) => {
    return index % 2 === 0 ? ["collection", element] : ["doc", element];
  });

  // Segments alternate from the database: collection, document, collection...
  return urlParts.reduce(
    (_db, [method, pathPart]) =>
      method === "doc"
        ? (_db as CollectionReference).doc(pathPart)
        : (_db as Firestore | DocumentReference).collection(pathPart),
    db as Firestore | CollectionReference | DocumentReference,
  ) as CollectionReference | DocumentReference;
};

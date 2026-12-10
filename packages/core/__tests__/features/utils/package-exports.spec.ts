import * as core from "index";

/**
 * Everything the package exports is an API its users can count on. The helpers the modules share among themselves
 * stay out of it.
 */
describe("Package [ Exports ]", () => {
  it.each(["getCacheDataValue", "getCacheEventGroup"])("should not export %s, which only the cache uses", (name) => {
    expect(Object.keys(core)).not.toContain(name);
  });
});

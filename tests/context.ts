// Empty fields are explicit in the DSH tool contract, including in event replay tests.
export const contextArgs = (fields: Record<string, unknown> = {}) => ({
  testOrder: [],
  commands: [],
  comparisons: [],
  topics: [],
  missing: [],
  controls: [],
  ...fields,
})

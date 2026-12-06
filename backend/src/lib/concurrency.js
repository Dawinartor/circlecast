// Runs fn over items with at most `limit` calls at a time. Results in the order of the items.
// A call that throws doesn't stop the others; its result is { error } (callers that care catch
// inside fn anyway).
async function mapLimit(items, limit, fn) {
  const list = [...items];
  const results = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      try {
        results[i] = await fn(list[i], i);
      } catch (error) {
        results[i] = { error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return results;
}

module.exports = { mapLimit };

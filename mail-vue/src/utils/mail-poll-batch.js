// Commit a batch only while it still belongs to the active view. Each next
// request starts at the last applied ID, even after a failed network request.
export async function pollMailbox({ view, fetchBatch, current, filtered }) {
  const batchSize = 20
  for (let page = 0; page < 5; page++) {
    const marker = view.latestEmail
    if (!marker || !current() || !view.canSelect) return
    const items = await fetchBatch(marker.emailId)
    if (!current() || !view.canSelect || marker !== view.latestEmail || !items.length) return
    if (filtered) {
      view.refreshList()
      return
    }
    // The API returns the next window newest-first. Apply oldest-first so
    // either display order can advance the cursor without a gap.
    for (const row of items.slice().sort((a, b) => a.emailId - b.emailId)) {
      if (row.emailId <= view.latestEmail.emailId) continue
      row.reqAccountId = marker.reqAccountId
      row.allReceive = marker.allReceive
      // Ascending pagination may have already rendered this row. It still
      // counts as delivered, but a thrown insertion must leave it retryable.
      view.addItem(row, true)
      if (view.latestEmail.emailId < row.emailId) view.latestEmail = row
    }
    if (items.length < batchSize || view.latestEmail.emailId <= marker.emailId) return
  }
}

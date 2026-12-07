import { createJob, loadJob, saveJob } from './jobs.mjs'
const id = process.argv[2]
try {
  const job = await loadJob(id)
  if (job.status === 'queued' && job.input) {
    await createJob(job.input, true)
  }
} catch (error) {
  const job = await loadJob(id).catch(() => null)
  if (job && !job.submission_attempted) {
    job.status = 'failed'
    job.error = String(error.message || error)
    await saveJob(job)
  }
}

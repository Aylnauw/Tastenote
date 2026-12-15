// The list of downloads at the bottom right (M13, look A), left of whatever panel is there.

import { useSyncExternalStore } from "react";
import { Icon } from "../board/icons";
import type { Job, Queue } from "./queue";
import { problemLine, progressWords } from "./words";
import "./media.css";

export function Downloads({ queue }: { queue: Queue }) {
  const jobs = useSyncExternalStore(queue.subscribe, queue.jobs);
  if (jobs.length === 0) return null;
  const running = jobs.findIndex((j) => j.state === "downloading" || j.state === "converting" || j.state === "saving");
  return (
    <section className="dl" aria-label="Downloads">
      <div className="dl-head">
        <b>Downloads</b>
        <span>{running >= 0 ? `${running + 1} of ${jobs.length}` : jobs.every((j) => j.state === "failed") ? `${jobs.length} failed` : jobs.length}</span>
      </div>
      <ul>
        {jobs.map((job) => <Row key={job.key} job={job} queue={queue} />)}
      </ul>
    </section>
  );
}

function Row({ job, queue }: { job: Job; queue: Queue }) {
  const stopped = job.state === "failed" || job.state === "ask";
  const at = job.state === "failed" || job.state === "ask" ? null : progressWords(job.state, job.done, job.total, job.part, job.request.format);
  const name = job.title || job.source;
  return (
    <li className="dl-job">
      <span className="dl-name" title={name}>{name}</span>
      <button type="button" className="dl-x" aria-label={stopped ? `Remove ${name}` : `Cancel ${name}`} title={stopped ? "Remove" : "Cancel"} onClick={() => queue.cancel(job.key)}><Icon name="close" /></button>
      {at && at.filled !== null && (
        <div className="dl-track" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at.filled * 100)}>
          <i style={{ width: `${at.filled * 100}%` }} />
        </div>
      )}
      {at && <span className="dl-line">{at.line}</span>}
      {stopped && <span className="dl-line is-bad" role="alert">{problemLine(job.problem!)}</span>}
      {job.state === "ask" && <button type="button" className="dl-act" onClick={() => queue.retry(job.key, true)}>Download anyway</button>}
      {job.state === "failed" && <button type="button" className="dl-act" onClick={() => queue.retry(job.key)}>Try again</button>}
    </li>
  );
}

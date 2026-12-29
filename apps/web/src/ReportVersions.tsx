import { displayTime, type Report } from './movement-data'

function Source({ report }: { report: Report }) {
  return <>
    <dl className="source">
      <dt>Occurred</dt><dd><time dateTime={report.occurredAt}>{displayTime(report.occurredAt)}</time></dd>
      <dt>Recorded</dt><dd><time dateTime={report.recordedAt}>{displayTime(report.recordedAt)}</time></dd>
      <dt>Source</dt><dd>{report.organizationId} · {report.authorId}</dd>
      {report.details && <><dt>Description</dt><dd className="whitespace-pre-wrap">{report.details}</dd></>}
      <dt>Evidence</dt><dd>{report.evidenceReference ?? 'None provided'}</dd>
      {report.reason && <><dt>Reason</dt><dd>{report.reason}</dd></>}
    </dl>
  </>
}

export function GateHistory({ label, name, versions }: { label: string; name: string; versions: Report[] }) {
  const current = versions[0]
  return <section className={'gate' + (current ? ' filed' : '')}>
    <h4>{label} · {name}</h4>
    {!current ? <p>No report yet</p> : <>
      <p>Report #{current.id} {current.correctsReportId && <span className="badge">Corrected</span>}</p>
      <Source report={current}/>
      {versions.length > 1 && <details>
        <summary>View original and revisions ({versions.length})</summary>
        {[...versions].reverse().map(report => <section key={report.id}>
          <h5>{report.correctsReportId ? 'Revision' : 'Original'} #{report.id}
            {report.correctsReportId && ' · corrects #' + report.correctsReportId}
            {report === current && ' · effective'}</h5>
          <Source report={report}/>
        </section>)}
      </details>}
    </>}
  </section>
}

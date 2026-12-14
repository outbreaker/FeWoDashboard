export default function DeploymentTimestamp() {
  const timestamp = document.querySelector<HTMLMetaElement>('meta[name="deployment-time"]')?.content;
  if (!timestamp) return <p className="deployment-timestamp">Lokale Version – noch nicht deployed.</p>;

  const formatted = new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'medium',
    timeStyle: 'long',
    timeZone: 'Europe/Berlin',
  }).format(new Date(timestamp));

  return <p className="deployment-timestamp">Bereitgestellt am <time dateTime={timestamp}>{formatted}</time></p>;
}

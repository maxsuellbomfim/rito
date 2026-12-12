export function NomeProduto() {
  return <span className="pp-nome">Pauta<b>Pro</b></span>;
}

export function Simbolo({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 408 455" className={className} aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M0 0H227a180.5 180.5 0 0 1 0 361h-60v46a47 47 0 0 1-47 47V327a107 107 0 0 1 107-107 40 40 0 0 0 0-80H66L44 93h183a87.5 87.5 0 0 1 0 175 59 59 0 0 0-58 46h58a133.5 133.5 0 0 0 0-267H22Z M0 221h145q-24 18-38 46H0Z M0 314h94v47H0Z M0 407h94v47H0Z"/>
    </svg>
  );
}

export function Assinatura() {
  return (
    <div className="pp-assinatura">
      <img src={import.meta.env.BASE_URL + 'mb.svg'} alt="" width="22" height="30" />
      <span>MB Soluções Jurídicas</span>
    </div>
  );
}

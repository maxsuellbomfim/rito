export function Monograma({ className }: { className: string }) {
  return <img className={className + ' object-contain'} src={import.meta.env.BASE_URL + 'mb.svg'} alt="" />;
}

export function NomeEscritorio() {
  return <span className="mb-escritorio">Maxsuell Bomfim<small>Advocacia</small></span>;
}

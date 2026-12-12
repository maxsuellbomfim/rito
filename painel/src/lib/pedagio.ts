// Pedágio da primeira conta: quem construiu o Rito junto. O desafio foi lançado no X e essa turma fez o projeto,
// então quem cria o escritório passa por aqui e segue cada um (abre o perfil no X; o painel não confere o "seguir").
// Para mudar a lista, edite só este arquivo. Lista vazia = o passo some do cadastro.
export interface Contribuidor {
  /** @ no X, sem o @ */
  x: string;
  /** nome que aparece no cartão (opcional) */
  nome?: string;
  /** o que fez no projeto, em poucas palavras (opcional) */
  papel?: string;
}

export const CONTRIBUIDORES: Contribuidor[] = [
  { x: 'ulyssesvercosa' },
  { x: '_Anderson_kl' },
  { x: 'FelipeMolenda' },
  { x: 'euyuriadriel' },
  { x: 'lucashfelix47' },
  { x: 'Rakiidan' },
  { x: 'cavalcareadv' },
  { x: 'luizhfr9' },
  { x: 'alcymarjunior' },
];

/** quem criou o Rito: aparece no fim da página Pedágio ("quer mais projetos como esse?"). Vazio = não aparece. */
export const AUTOR_X = 'mongarde_';

export const linkSeguir = (x: string) => `https://x.com/intent/follow?screen_name=${encodeURIComponent(x)}`;

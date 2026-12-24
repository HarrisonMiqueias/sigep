import { Alert, Spinner } from 'react-bootstrap';
import { iniciais } from '../utils/format.js';

export function Aviso({ tipo = 'danger', children, aoFechar, className = '' }) {
  if (!children) return null;
  return (
    <Alert variant={tipo} dismissible={Boolean(aoFechar)} onClose={aoFechar} className={className}>
      {children}
    </Alert>
  );
}

export function Carregando({ texto = 'Carregando...' }) {
  return (
    <div className="carregando-bloco">
      <Spinner animation="border" role="status" variant="primary" />
      <span>{texto}</span>
    </div>
  );
}

export function Avatar({ nome, fotoUrl, grande = false }) {
  return (
    <span className={`avatar ${grande ? 'avatar-grande' : ''}`} aria-hidden="true">
      {fotoUrl ? (
        <img
          src={fotoUrl}
          alt=""
          loading="lazy"
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
      ) : null}
      {!fotoUrl ? iniciais(nome) : null}
    </span>
  );
}

export function AvatarComFallback({ nome, fotoUrl, grande = false }) {
  // Se a foto falhar, mostra as iniciais por baixo da imagem
  return (
    <span className={`avatar ${grande ? 'avatar-grande' : ''}`} aria-hidden="true">
      {iniciais(nome)}
      {fotoUrl ? (
        <img
          src={fotoUrl}
          alt=""
          loading="lazy"
          style={{ position: 'absolute', inset: 0, borderRadius: '50%' }}
          onError={(e) => { e.currentTarget.remove(); }}
        />
      ) : null}
    </span>
  );
}

export function Pessoa({ nome, sub, fotoUrl, grande = false }) {
  return (
    <div className="pessoa">
      <AvatarComFallback nome={nome} fotoUrl={fotoUrl} grande={grande} />
      <div className="texto-quebra">
        <div className="pessoa-nome">{nome || '—'}</div>
        {sub ? <div className="pessoa-sub">{sub}</div> : null}
      </div>
    </div>
  );
}

const CLASSE_ETIQUETA = {
  agendada: 'etiqueta-info',
  em_preparacao: 'etiqueta-alerta',
  em_andamento: 'etiqueta-sucesso',
  suspensa: 'etiqueta-alerta',
  encerrada: 'etiqueta-neutra',
  cancelada: 'etiqueta-perigo',
  preparada: 'etiqueta-info',
  aberta: 'etiqueta-sucesso',
  aprovada: 'etiqueta-sucesso',
  rejeitada: 'etiqueta-perigo',
  empate: 'etiqueta-alerta',
  inconclusivo: 'etiqueta-perigo',
  sem_quorum: 'etiqueta-perigo',
  pendente: 'etiqueta-neutra',
  presente: 'etiqueta-sucesso',
  ausente: 'etiqueta-perigo',
  justificado: 'etiqueta-alerta',
  licenciado: 'etiqueta-info',
  ativo: 'etiqueta-sucesso',
  bloqueado: 'etiqueta-perigo',
  inativo: 'etiqueta-neutra',
  publicada: 'etiqueta-sucesso',
  rascunho: 'etiqueta-neutra',
  em_tramitacao: 'etiqueta-info',
  aguardando_votacao: 'etiqueta-alerta',
  em_discussao: 'etiqueta-info',
  em_votacao: 'etiqueta-alerta',
  arquivada: 'etiqueta-neutra',
  retirada: 'etiqueta-neutra',
  adiada: 'etiqueta-alerta',
  em_fala: 'etiqueta-sucesso',
  solicitado: 'etiqueta-alerta',
  autorizado: 'etiqueta-sucesso',
  encerrado: 'etiqueta-neutra',
  negado: 'etiqueta-perigo',
  ausente_temporario: 'etiqueta-alerta',
};

export function StatusBadge({ valor, rotulo }) {
  if (!valor) return null;
  return <span className={`etiqueta ${CLASSE_ETIQUETA[valor] || 'etiqueta-neutra'}`}>{rotulo || valor}</span>;
}

export function Vazio({ icone = 'bi-inbox', titulo = 'Nenhum registro encontrado', children }) {
  return (
    <div className="vazio">
      <i className={`bi ${icone}`} aria-hidden="true" />
      <div className="fw-semibold">{titulo}</div>
      {children ? <div className="small mt-1">{children}</div> : null}
    </div>
  );
}

export function Paginacao({ page, totalPaginas, aoMudar, total, limite }) {
  if (!total && !totalPaginas) return null;
  const paginas = Math.max(1, Number(totalPaginas) || Math.ceil((Number(total) || 0) / (Number(limite) || 20)) || 1);
  if (paginas <= 1) {
    return total ? <div className="texto-suave small mt-2">{total} registro(s)</div> : null;
  }
  const atual = Math.max(1, Math.min(Number(page) || 1, paginas));
  const botoes = [];
  const inicio = Math.max(1, atual - 2);
  const fim = Math.min(paginas, atual + 2);
  for (let p = inicio; p <= fim; p++) botoes.push(p);
  return (
    <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mt-3">
      <span className="texto-suave small">{Number(total) || 0} registro(s) — página {atual} de {paginas}</span>
      <div className="btn-group btn-group-sm" role="group" aria-label="Paginação">
        <button type="button" className="btn btn-outline-secondary" disabled={atual <= 1} onClick={() => aoMudar(atual - 1)}>
          <i className="bi bi-chevron-left" />
        </button>
        {inicio > 1 ? <button type="button" className="btn btn-outline-secondary" onClick={() => aoMudar(1)}>1</button> : null}
        {inicio > 2 ? <span className="btn btn-outline-secondary disabled">…</span> : null}
        {botoes.map((p) => (
          <button
            key={p}
            type="button"
            className={`btn ${p === atual ? 'btn-sigep' : 'btn-outline-secondary'}`}
            onClick={() => aoMudar(p)}
          >
            {p}
          </button>
        ))}
        {fim < paginas - 1 ? <span className="btn btn-outline-secondary disabled">…</span> : null}
        {fim < paginas ? <button type="button" className="btn btn-outline-secondary" onClick={() => aoMudar(paginas)}>{paginas}</button> : null}
        <button type="button" className="btn btn-outline-secondary" disabled={atual >= paginas} onClick={() => aoMudar(atual + 1)}>
          <i className="bi bi-chevron-right" />
        </button>
      </div>
    </div>
  );
}

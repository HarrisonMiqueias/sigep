import { Modal, Button, Spinner } from 'react-bootstrap';
import { Aviso } from './Comuns.jsx';

export function ModalBase({ aberto, titulo, aoFechar, children, rodape, tamanho = 'lg', bloqueado = false }) {
  return (
    <Modal show={Boolean(aberto)} onHide={bloqueado ? () => {} : aoFechar} size={tamanho} centered scrollable backdrop={bloqueado ? 'static' : true}>
      <Modal.Header closeButton={!bloqueado}>
        <Modal.Title as="h5" className="fw-bold">{titulo}</Modal.Title>
      </Modal.Header>
      <Modal.Body>{children}</Modal.Body>
      {rodape ? <Modal.Footer>{rodape}</Modal.Footer> : null}
    </Modal>
  );
}

export function Campo({ rotulo, children, dica, className = '', obrigatorio = false }) {
  return (
    <div className={`mb-3 ${className}`}>
      {rotulo ? (
        <label className="form-label fw-semibold small mb-1">
          {rotulo}{obrigatorio ? <span className="text-danger"> *</span> : null}
        </label>
      ) : null}
      {children}
      {dica ? <div className="form-text small">{dica}</div> : null}
    </div>
  );
}

export function Feedback({ erro, sucesso, aoFecharErro, aoFecharSucesso }) {
  if (!erro && !sucesso) return null;
  return (
    <div className="mb-3">
      {erro ? <Aviso tipo="danger" aoFechar={aoFecharErro}>{erro}</Aviso> : null}
      {sucesso ? <Aviso tipo="success" aoFechar={aoFecharSucesso}>{sucesso}</Aviso> : null}
    </div>
  );
}

export function BotaoCarregando({ carregando, children, variante = 'btn-sigep', className = '', ...props }) {
  return (
    <button type="button" className={`btn ${variante} ${className}`} disabled={carregando || props.disabled} {...props}>
      {carregando ? <Spinner animation="border" size="sm" className="me-2" /> : null}
      {children}
    </button>
  );
}

export function SelectIcone({ valor, aoMudar, opcoes, placeholder }) {
  return (
    <select className="form-select" value={valor ?? ''} onChange={(e) => aoMudar(e.target.value)}>
      {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
      {(opcoes || []).map((o) => (
        <option key={o.valor} value={o.valor}>{o.rotulo}</option>
      ))}
    </select>
  );
}

export function SimNao({ valor, aoMudar, disabled = false }) {
  return (
    <div className="form-check form-switch">
      <input className="form-check-input" type="checkbox" role="switch" checked={Boolean(valor)} disabled={disabled} onChange={(e) => aoMudar(e.target.checked)} />
    </div>
  );
}

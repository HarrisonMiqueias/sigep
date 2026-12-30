import { useCallback, useEffect, useRef, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarDataHora, rotulo } from '../../utils/format.js';
import { Aviso, Carregando, Paginacao, Vazio } from '../../components/Comuns.jsx';
import { Feedback, SelectIcone } from '../../components/Ui.jsx';

const MODULOS = [
  ['auth', 'Autenticação'],
  ['usuarios', 'Usuários'],
  ['perfis', 'Perfis'],
  ['vereadores', 'Vereadores'],
  ['partidos', 'Partidos'],
  ['legislaturas', 'Legislaturas'],
  ['mesa', 'Mesa Diretora'],
  ['comissoes', 'Comissões'],
  ['tipos_sessoes', 'Tipos de sessão'],
  ['tipos_materias', 'Tipos de matéria'],
  ['tipos_discursos', 'Tipos de discurso'],
  ['sessoes', 'Sessões'],
  ['presenca', 'Presença'],
  ['pauta', 'Pauta'],
  ['materias', 'Matérias'],
  ['votacoes', 'Votações'],
  ['discursos', 'Discursos'],
  ['painel', 'Telão / painel'],
  ['relatorios', 'Relatórios'],
  ['configuracoes', 'Configurações'],
  ['arquivos', 'Arquivos'],
  ['sistema', 'Sistema'],
].map(([valor, nome]) => ({ valor, rotulo: nome }));

const FORM_FILTRO = { modulo: '', acao: '', texto: '', situacao: '' };

export default function Auditoria() {
  const { temPermissao } = useAuth();
  const [filtros, setFiltros] = useState(FORM_FILTRO);
  const [pagina, setPagina] = useState(1);
  const [limite, setLimite] = useState(25);
  const [dados, setDados] = useState({ itens: [], total: 0, totalPaginas: 1 });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [expandido, setExpandido] = useState(null);
  const [verificando, setVerificando] = useState(false);
  const [resultadoVerif, setResultadoVerif] = useState(null);
  const [autorizarExcluirHistorico, setAutorizarExcluirHistorico] = useState(false);
  const [excluindoHistorico, setExcluindoHistorico] = useState(false);
  const debounce = useRef(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const params = { pagina, limite };
      if (filtros.modulo) params.modulo = filtros.modulo;
      if (filtros.acao.trim()) params.acao = filtros.acao.trim();
      if (filtros.texto.trim()) params.texto = filtros.texto.trim();
      if (filtros.situacao) params.situacao = filtros.situacao;
      const { data } = await api.get('/auditoria', { params });
      setDados({
        itens: data.itens || [],
        total: data.total || 0,
        totalPaginas: data.totalPaginas || Math.ceil((data.total || 0) / limite) || 1,
      });
      setAutorizarExcluirHistorico(Boolean(data.autorizarExcluirHistorico));
      setErro('');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar a trilha de auditoria.'));
    } finally {
      setCarregando(false);
    }
  }, [pagina, limite, filtros]);

  useEffect(() => { carregar(); }, [carregar]);

  const filtrar = (novo) => {
    setFiltros(novo);
    setPagina(1);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {}, 250);
  };

  const verificarIntegridade = async () => {
    setVerificando(true);
    setErro('');
    try {
      const { data } = await api.get('/auditoria/verificar');
      setResultadoVerif(data);
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível verificar a integridade da auditoria.'));
    } finally {
      setVerificando(false);
    }
  };

  const limpar = () => {
    setFiltros(FORM_FILTRO);
    setPagina(1);
  };

  const excluirHistorico = async () => {
    const ok = window.confirm('Excluir todo o histórico de auditoria? Esta ação não pode ser desfeita.');
    if (!ok) return;
    const confirmacao = window.prompt('Digite EXCLUIR para confirmar a exclusão definitiva do histórico de auditoria:');
    if (confirmacao !== 'EXCLUIR') return;
    setExcluindoHistorico(true);
    setErro('');
    setSucesso('');
    try {
      const { data } = await api.delete('/auditoria/historico');
      setResultadoVerif(null);
      setSucesso(`Histórico de auditoria excluído (${data.totalExcluido || 0} registro(s)).`);
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível excluir o histórico de auditoria.'));
    } finally {
      setExcluindoHistorico(false);
    }
  };

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Trilha de auditoria</h1>
          <p>Registros imutáveis e encadeados por hash de todas as operações sensíveis do sistema.</p>
        </div>
        {temPermissao('auditoria.ver') ? (
          <button type="button" className="btn btn-dourado" disabled={verificando} onClick={verificarIntegridade}>
            <i className={`bi ${verificando ? 'bi-hourglass-split' : 'bi-shield-check'} me-1`} />
            {verificando ? 'Verificando...' : 'Verificar integridade'}
          </button>
        ) : null}
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      {resultadoVerif ? (
        <div className="mb-3">
          {resultadoVerif.ok ? (
            <Aviso tipo="success" aoFechar={() => setResultadoVerif(null)}>
              <div className="d-flex align-items-start gap-2">
                <i className="bi bi-patch-check-fill fs-5" />
                <div>
                  <div className="fw-semibold">Trilha íntegra</div>
                  <div className="small">{resultadoVerif.mensagem}</div>
                  <div className="small mt-1">
                    Registros conferidos: <strong>{resultadoVerif.total}</strong>
                    {resultadoVerif.ultimoId ? <> · último ID <strong>#{resultadoVerif.ultimoId}</strong></> : null}
                    {resultadoVerif.conferidoEm ? ` · conferido em ${formatarDataHora(resultadoVerif.conferidoEm)}` : ''}
                  </div>
                  {resultadoVerif.checkpoint ? (
                    <div className="small texto-quebra">
                      Checkpoint: ID {resultadoVerif.checkpoint.ultimoId} · total {resultadoVerif.checkpoint.total} · hash <span className="mono">{resultadoVerif.checkpoint.ultimoHash}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            </Aviso>
          ) : (
            <Aviso tipo="danger" aoFechar={() => setResultadoVerif(null)}>
              <div className="d-flex align-items-start gap-2">
                <i className="bi bi-exclamation-octagon-fill fs-5" />
                <div>
                  <div className="fw-semibold">Divergência detectada na auditoria ({resultadoVerif.motivo || 'INCONSISTENCIA'})</div>
                  <div className="small">{resultadoVerif.mensagem}</div>
                  <div className="small mt-1">
                    {resultadoVerif.id ? <>Registro suspeito: <strong>#{resultadoVerif.id}</strong> · </> : null}
                    {resultadoVerif.totalConferido != null ? <>registros conferidos antes da falha: <strong>{resultadoVerif.totalConferido}</strong> · </> : null}
                    {resultadoVerif.conferidoEm ? `em ${formatarDataHora(resultadoVerif.conferidoEm)}` : ''}
                  </div>
                  <div className="small mt-1">A divergência foi registrada em <code>logs_sistema</code> para investigação.</div>
                </div>
              </div>
            </Aviso>
          )}
        </div>
      ) : null}

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-3">
              <label className="form-label small fw-semibold mb-1">Módulo</label>
              <SelectIcone valor={filtros.modulo} aoMudar={(v) => filtrar({ ...filtros, modulo: v })} placeholder="Todos" opcoes={MODULOS} />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold mb-1">Ação</label>
              <input className="form-control" placeholder="Ex.: votacao" value={filtros.acao} onChange={(e) => filtrar({ ...filtros, acao: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold mb-1">Texto livre</label>
              <input className="form-control" placeholder="Usuário, e-mail, descrição..." value={filtros.texto} onChange={(e) => filtrar({ ...filtros, texto: e.target.value })} />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold mb-1">Situação</label>
              <SelectIcone valor={filtros.situacao} aoMudar={(v) => filtrar({ ...filtros, situacao: v })} placeholder="Todas"
                opcoes={[{ valor: 'falha', rotulo: 'Falhas / negadas / bloqueios' }]} />
            </div>
            <div className="col-md-1">
              <label className="form-label small fw-semibold mb-1">Por pág.</label>
              <select className="form-select" value={limite} onChange={(e) => { setLimite(Number(e.target.value)); setPagina(1); }}>
                {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="col-12 d-flex gap-2">
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={carregar}><i className="bi bi-arrow-clockwise me-1" /> Atualizar</button>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={limpar}>Limpar filtros</button>
              {autorizarExcluirHistorico ? (
                <button type="button" className="btn btn-sm btn-outline-danger ms-auto" disabled={excluindoHistorico} onClick={excluirHistorico}>
                  <i className={`bi ${excluindoHistorico ? 'bi-hourglass-split' : 'bi-trash3'} me-1`} />
                  {excluindoHistorico ? 'Excluindo...' : 'Excluir histórico'}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !dados.itens.length ? <div className="p-4"><Carregando texto="Carregando auditoria..." /></div> : null}
          {!carregando && dados.itens.length === 0 ? (
            <Vazio icone="bi-fingerprint" titulo="Nenhum registro de auditoria encontrado">Ajuste os filtros ou limpe a busca.</Vazio>
          ) : null}
          {dados.itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th style={{ width: 54 }}>ID</th>
                  <th>Data / hora</th>
                  <th>Usuário</th>
                  <th>Ação / módulo</th>
                  <th>Descrição</th>
                  <th>Origem</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {dados.itens.map((a) => {
                  const aberto = expandido === a.id;
                  const falha = /falh|negad|bloque|inval|incorret|expirad|sem_permissao|nao_autorizado/i.test(String(a.acao || ''));
                  return (
                    <tr key={a.id} className={aberto ? 'table-active' : ''}>
                      <td className="mono small">#{a.id}</td>
                      <td className="small" style={{ whiteSpace: 'nowrap' }}>{formatarDataHora(a.criado_em)}</td>
                      <td className="small">
                        <div className="fw-semibold">{a.usuario_nome || <span className="texto-suave">Sistema / anônimo</span>}</div>
                        {a.usuario_email ? <div className="texto-suave">{a.usuario_email}</div> : null}
                        {a.perfil ? <div className="texto-suave">{a.perfil}</div> : null}
                      </td>
                      <td className="small">
                        <div className="fw-semibold">
                          <i className={`bi ${falha ? 'bi-exclamation-triangle text-danger' : 'bi-activity'} me-1`} />
                          {a.acao}
                        </div>
                        <div className="texto-suave">{rotulo('modulo', a.modulo) === '—' ? (MODULOS.find((m) => m.valor === a.modulo)?.rotulo || a.modulo) : rotulo('modulo', a.modulo)}</div>
                      </td>
                      <td className="small" style={{ maxWidth: 420 }}>
                        <div className="texto-quebra">{a.descricao || '—'}</div>
                        {a.entidade ? <div className="texto-suave">Entidade: {a.entidade}{a.entidade_id ? ` · ${String(a.entidade_id).slice(0, 12)}...` : ''}</div> : null}
                      </td>
                      <td className="small">
                        <div className="texto-suave">IP {a.ip || '—'}</div>
                        {a.sessao_id ? <div className="texto-suave">Sessão {String(a.sessao_id).slice(0, 8)}...</div> : null}
                      </td>
                      <td className="text-end">
                        <button type="button" className="btn btn-sm btn-outline-secondary" title="Detalhes"
                          onClick={() => setExpandido(aberto ? null : a.id)}>
                          <i className={`bi ${aberto ? 'bi-chevron-up' : 'bi-chevron-down'}`} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>
      <Paginacao page={pagina} totalPaginas={dados.totalPaginas} aoMudar={setPagina} total={dados.total} limite={limite} />

      {expandido ? (() => {
        const a = dados.itens.find((x) => x.id === expandido);
        if (!a) return null;
        return (
          <div className="sigep-card mt-3">
            <div className="sigep-card-header d-flex justify-content-between align-items-center">
              <h5>Registro #{a.id} — {a.acao}</h5>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setExpandido(null)}>Fechar</button>
            </div>
            <div className="sigep-card-body">
              <div className="row g-2 small mb-3">
                <div className="col-md-6"><strong>Data/hora:</strong> {formatarDataHora(a.criado_em)}</div>
                <div className="col-md-6"><strong>Usuário:</strong> {a.usuario_nome || 'Sistema'}{a.usuario_email ? ` (${a.usuario_email})` : ''}</div>
                <div className="col-md-4"><strong>Módulo:</strong> {a.modulo || '—'}</div>
                <div className="col-md-4"><strong>Entidade:</strong> {a.entidade || '—'} {a.entidade_id ? `(${a.entidade_id})` : ''}</div>
                <div className="col-md-4"><strong>Sessão:</strong> {a.sessao_id || '—'}</div>
                <div className="col-md-4"><strong>IP:</strong> {a.ip || '—'}</div>
                <div className="col-md-4"><strong>Perfil:</strong> {a.perfil || '—'}</div>
                <div className="col-12"><strong>User agent:</strong> <span className="texto-quebra">{a.user_agent || '—'}</span></div>
                {a.justificativa ? <div className="col-12"><strong>Justificativa:</strong> {a.justificativa}</div> : null}
                <div className="col-12"><strong>Hash anterior:</strong> <span className="mono texto-quebra">{a.hash_anterior}</span></div>
                <div className="col-12"><strong>Hash deste registro:</strong> <span className="mono texto-quebra">{a.hash}</span></div>
              </div>
              <div className="fw-semibold small mb-1">Dados registrados</div>
              <pre className="bg-light border rounded-3 p-3 small mb-0" style={{ maxHeight: 320, overflow: 'auto' }}>
                {JSON.stringify(a.dados ?? {}, null, 2)}
              </pre>
            </div>
          </div>
        );
      })() : null}
    </div>
  );
}

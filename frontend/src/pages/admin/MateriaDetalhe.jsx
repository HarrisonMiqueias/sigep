import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import {
  formatarBytes, formatarData, formatarDataHora, isoParaInput, rotulo,
} from '../../utils/format.js';
import { Carregando, Pessoa, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';
import { SITUACOES_MATERIA } from './Materias.jsx';

const TIPOS_DOC = [
  { valor: 'anexo', rotulo: 'Anexo' },
  { valor: 'parecer', rotulo: 'Parecer' },
  { valor: 'emenda', rotulo: 'Emenda' },
  { valor: 'substitutivo', rotulo: 'Substitutivo' },
  { valor: 'justificativa', rotulo: 'Justificativa' },
  { valor: 'outro', rotulo: 'Outro' },
];
const TIPOS_AUTOR = [
  { valor: 'autor', rotulo: 'Autor' },
  { valor: 'coautor', rotulo: 'Coautor' },
];

export default function MateriaDetalhe() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { temPermissao } = useAuth();
  const podeEditar = temPermissao('materias.editar');
  const podeExcluir = temPermissao('materias.excluir');
  const podeVerVotacoes = temPermissao('votacoes.ver', 'sessoes.ver');

  const [m, setM] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const [comissoes, setComissoes] = useState([]);
  const [vereadores, setVereadores] = useState([]);
  const [sessoes, setSessoes] = useState([]);

  const [modalEditar, setModalEditar] = useState(false);
  const [formEditar, setFormEditar] = useState({ ementa: '', textoIntegral: '', dataApresentacao: '', comissaoId: '', situacao: 'apresentada' });
  const [erroForm, setErroForm] = useState('');

  const [autor, setAutor] = useState({ vereadorId: '', nomeAutor: '', tipo: 'autor' });
  const [tram, setTram] = useState({ descricao: '', situacao: '', sessaoId: '' });
  const [doc, setDoc] = useState({ titulo: '', tipo: 'anexo' });
  const arquivoRef = useRef(null);

  const carregar = useCallback(async () => {
    if (!id) return;
    try {
      const { data } = await api.get(`/materias/${id}`);
      setM(data);
      setErro('');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar a matéria.'));
    } finally {
      setCarregando(false);
    }
  }, [id]);

  useEffect(() => {
    setCarregando(true);
    setM(null);
    carregar();
  }, [carregar]);

  useEffect(() => {
    if (!podeEditar) return;
    Promise.all([
      api.get('/comissoes').catch(() => ({ data: { itens: [] } })),
      api.get('/vereadores', { params: { limite: 200 } }).catch(() => ({ data: { itens: [] } })),
      api.get('/sessoes', { params: { limite: 100 } }).catch(() => ({ data: { itens: [] } })),
    ]).then(([rc, rv, rs]) => {
      setComissoes(rc.data.itens || []);
      setVereadores(rv.data.itens || []);
      setSessoes(rs.data.itens || []);
    });
  }, [podeEditar]);

  const executar = async (fn, msg) => {
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      const r = await fn();
      if (msg) setSucesso(msg);
      await carregar();
      return r;
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível concluir a ação.'));
      await carregar();
      return null;
    } finally {
      setOcupado(false);
    }
  };

  const abrirEdicao = () => {
    setFormEditar({
      ementa: m.ementa || '',
      textoIntegral: m.texto_integral || '',
      dataApresentacao: isoParaInput(m.data_apresentacao),
      comissaoId: m.comissao_id || '',
      situacao: m.situacao || 'apresentada',
    });
    setErroForm('');
    setModalEditar(true);
  };

  const salvarEdicao = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (formEditar.ementa.trim().length < 10) { setErroForm('Informe a ementa (mínimo 10 caracteres).'); return; }
    setOcupado(true);
    try {
      await api.put(`/materias/${id}`, {
        ementa: formEditar.ementa.trim(),
        textoIntegral: formEditar.textoIntegral,
        dataApresentacao: formEditar.dataApresentacao || null,
        comissaoId: formEditar.comissaoId || null,
        situacao: formEditar.situacao,
      });
      setSucesso('Matéria atualizada.');
      setModalEditar(false);
      await carregar();
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível salvar a matéria.'));
    } finally {
      setOcupado(false);
    }
  };

  const excluir = async () => {
    if (!window.confirm(`Excluir ${m.tipo_sigla} ${m.numero}/${m.ano}?`)) return;
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      await api.delete(`/materias/${id}`);
      navigate('/admin/materias');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível excluir a matéria.'));
    } finally {
      setOcupado(false);
    }
  };

  const adicionarAutor = async (e) => {
    e.preventDefault();
    if (!autor.vereadorId && autor.nomeAutor.trim().length < 2) {
      setErro('Selecione um vereador ou informe o nome do autor.'); return;
    }
    const r = await executar(() => api.post(`/materias/${id}/autores`, {
      vereadorId: autor.vereadorId || undefined,
      nomeAutor: autor.vereadorId ? undefined : autor.nomeAutor.trim(),
      tipo: autor.tipo,
    }), 'Autor adicionado.');
    if (r !== null) setAutor({ vereadorId: '', nomeAutor: '', tipo: 'autor' });
  };

  const removerAutor = async (a) => {
    if (!window.confirm(`Remover ${a.nome_parlamentar || a.nome_autor} dos autores?`)) return;
    await executar(() => api.delete(`/materias/${id}/autores/${a.id}`), 'Autor removido.');
  };

  const registrarTramitacao = async (e) => {
    e.preventDefault();
    if (tram.descricao.trim().length < 3) { setErro('Descreva a tramitação (mínimo 3 caracteres).'); return; }
    const r = await executar(() => api.post(`/materias/${id}/tramitacoes`, {
      descricao: tram.descricao.trim(),
      situacao: tram.situacao || undefined,
      sessaoId: tram.sessaoId || undefined,
    }), 'Tramitação registrada.');
    if (r !== null) setTram({ descricao: '', situacao: '', sessaoId: '' });
  };

  const enviarDocumento = async (e) => {
    e.preventDefault();
    const arquivo = arquivoRef.current?.files?.[0];
    if (!arquivo) { setErro('Selecione um arquivo (PDF, PNG, JPEG ou WebP).'); return; }
    const fd = new FormData();
    fd.append('arquivo', arquivo);
    if (doc.titulo.trim()) fd.append('titulo', doc.titulo.trim());
    fd.append('tipo', doc.tipo);
    const r = await executar(() => api.post(`/materias/${id}/documentos`, fd), 'Documento anexado.');
    if (r !== null) {
      setDoc({ titulo: '', tipo: 'anexo' });
      if (arquivoRef.current) arquivoRef.current.value = '';
    }
  };

  const removerDocumento = async (d) => {
    if (!window.confirm(`Remover o documento “${d.titulo}”?`)) return;
    await executar(() => api.delete(`/materias/${id}/documentos/${d.id}`), 'Documento removido.');
  };

  if (carregando && !m) return <Carregando texto="Carregando matéria..." />;

  if (!m) {
    return (
      <div className="sigep-card">
        <div className="sigep-card-body">
          <Vazio icone="bi-journal-x" titulo="Matéria não encontrada">
            {erro || 'Verifique o endereço ou volte para a lista de matérias.'}
            <div className="mt-3"><Link to="/admin/materias" className="btn btn-sigep btn-sm">Voltar às matérias</Link></div>
          </Vazio>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap mb-2">
        <Link to="/admin/materias" className="btn btn-sm btn-outline-secondary">
          <i className="bi bi-arrow-left me-1" /> Matérias
        </Link>
        <div className="d-flex gap-2 flex-wrap">
          {podeEditar ? (
            <button type="button" className="btn btn-sm btn-sigep" disabled={ocupado} onClick={abrirEdicao}>
              <i className="bi bi-pencil me-1" /> Editar matéria
            </button>
          ) : null}
          {podeExcluir ? (
            <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado} onClick={excluir}>
              <i className="bi bi-trash me-1" /> Excluir
            </button>
          ) : null}
        </div>
      </div>

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap">
            <div style={{ minWidth: 0 }}>
              <div className="small texto-suave text-uppercase fw-bold" style={{ letterSpacing: '.05em' }}>
                {m.tipo_nome}
              </div>
              <h1 className="h4 fw-bold mb-1 mt-1">{m.tipo_sigla} {m.numero}/{m.ano}</h1>
              <div className="small texto-suave">
                Apresentada em {formatarData(m.data_apresentacao)}
                {m.comissao_sigla ? <> · <i className="bi bi-people me-1" />{m.comissao_sigla} — {m.comissao_nome}</> : null}
                {m.criado_por_nome ? <> · Protocolada por {m.criado_por_nome}</> : null}
              </div>
            </div>
            <StatusBadge valor={m.situacao} rotulo={rotulo('materiaSituacao', m.situacao)} />
          </div>
          <div className="border-top mt-3 pt-3">
            <div className="small texto-suave fw-semibold text-uppercase mb-1" style={{ letterSpacing: '.04em' }}>Ementa</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.ementa}</div>
          </div>
          {m.texto_integral ? (
            <div className="border-top mt-3 pt-3">
              <div className="small texto-suave fw-semibold text-uppercase mb-1" style={{ letterSpacing: '.04em' }}>Texto integral</div>
              <div style={{ whiteSpace: 'pre-wrap' }} className="small">{m.texto_integral}</div>
            </div>
          ) : null}
        </div>
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="row g-3">
        <div className="col-xl-7">
          {/* AUTORES */}
          <div className="sigep-card mb-3">
            <div className="sigep-card-header"><h5>Autores e coautores</h5></div>
            <div className="sigep-card-body">
              {(m.autores || []).length === 0 ? (
                <div className="small texto-suave">Nenhum autor registrado.</div>
              ) : (
                <div className="d-flex flex-column gap-2">
                  {(m.autores || []).map((a) => (
                    <div key={a.id} className="d-flex align-items-center gap-2 border rounded-3 p-2">
                      <Pessoa nome={a.nome_parlamentar || a.nome_autor || 'Autor'} sub={a.nome_parlamentar ? (a.nome_completo || '') : 'Autor externo'} fotoUrl={a.foto_url} />
                      <span className="etiqueta etiqueta-info ms-auto">{a.tipo === 'coautor' ? 'Coautor' : 'Autor'}</span>
                      {podeEditar ? (
                        <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado} title="Remover autor" onClick={() => removerAutor(a)}>
                          <i className="bi bi-x-lg" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}

              {podeEditar ? (
                <form onSubmit={adicionarAutor} className="border-top mt-3 pt-3">
                  <div className="row g-2 align-items-end">
                    <Campo rotulo="Vereador" className="col-md-5 mb-0">
                      <SelectIcone valor={autor.vereadorId} aoMudar={(v) => setAutor((f) => ({ ...f, vereadorId: v }))} placeholder="Selecione ou use nome livre"
                        opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))} />
                    </Campo>
                    <Campo rotulo="Ou nome do autor" className="col-md-4 mb-0">
                      <input className="form-control" maxLength={160} disabled={Boolean(autor.vereadorId)} value={autor.nomeAutor}
                        placeholder="Ex.: Mesa Diretora" onChange={(e) => setAutor((f) => ({ ...f, nomeAutor: e.target.value }))} />
                    </Campo>
                    <Campo rotulo="Tipo" className="col-md-3 mb-0">
                      <SelectIcone valor={autor.tipo} aoMudar={(v) => setAutor((f) => ({ ...f, tipo: v }))} opcoes={TIPOS_AUTOR} />
                    </Campo>
                  </div>
                  <button type="submit" className="btn btn-sm btn-sigep mt-2" disabled={ocupado}>
                    <i className="bi bi-plus-lg me-1" /> Adicionar autor
                  </button>
                </form>
              ) : null}
            </div>
          </div>

          {/* TRAMITAÇÕES */}
          <div className="sigep-card mb-3">
            <div className="sigep-card-header"><h5>Tramitações</h5></div>
            <div className="sigep-card-body">
              {(m.tramitacoes || []).length === 0 ? (
                <div className="small texto-suave">Nenhuma tramitação registrada.</div>
              ) : (
                <ul className="timeline">
                  {(m.tramitacoes || []).map((t) => (
                    <li key={t.id}>
                      <div className="small fw-semibold">
                        {t.situacao ? <StatusBadge valor={t.situacao} rotulo={rotulo('materiaSituacao', t.situacao)} /> : <span className="etiqueta etiqueta-neutra">Andamento</span>}
                        <span className="ms-2">{t.descricao}</span>
                      </div>
                      <div className="quando">
                        {formatarDataHora(t.criado_em)}
                        {t.usuario_nome ? ` · ${t.usuario_nome}` : ''}
                        {t.sessao_numero ? ` · Sessão ${t.sessao_numero}/${t.sessao_ano}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {podeEditar ? (
                <form onSubmit={registrarTramitacao} className="border-top mt-3 pt-3">
                  <div className="row g-2">
                    <Campo rotulo="Descrição do andamento" className="col-md-6 mb-0" obrigatorio>
                      <input className="form-control" maxLength={1000} value={tram.descricao}
                        onChange={(e) => setTram((f) => ({ ...f, descricao: e.target.value }))} placeholder="Ex.: Encaminhada à Comissão de Justiça." />
                    </Campo>
                    <Campo rotulo="Nova situação (opcional)" className="col-md-3 mb-0">
                      <SelectIcone valor={tram.situacao} aoMudar={(v) => setTram((f) => ({ ...f, situacao: v }))} placeholder="Manter atual"
                        opcoes={SITUACOES_MATERIA.map((s) => ({ valor: s, rotulo: rotulo('materiaSituacao', s) }))} />
                    </Campo>
                    <Campo rotulo="Sessão (opcional)" className="col-md-3 mb-0">
                      <SelectIcone valor={tram.sessaoId} aoMudar={(v) => setTram((f) => ({ ...f, sessaoId: v }))} placeholder="Nenhuma"
                        opcoes={sessoes.map((s) => ({ valor: s.id, rotulo: `${s.tipo_sigla || 'S'} ${s.numero}/${s.ano} — ${formatarData(s.data)}` }))} />
                    </Campo>
                  </div>
                  <button type="submit" className="btn btn-sm btn-sigep mt-2" disabled={ocupado}>
                    <i className="bi bi-plus-lg me-1" /> Registrar tramitação
                  </button>
                </form>
              ) : null}
            </div>
          </div>

          {/* DOCUMENTOS */}
          <div className="sigep-card mb-3">
            <div className="sigep-card-header"><h5>Documentos anexos</h5></div>
            <div className="sigep-card-body">
              {(m.documentos || []).length === 0 ? (
                <div className="small texto-suave">Nenhum documento anexado.</div>
              ) : (
                <div className="table-responsive">
                  <table className="table table-sm tabela-compacta align-middle mb-0">
                    <thead><tr><th>Título</th><th>Tipo</th><th>Tamanho</th><th>Enviado em</th><th className="text-end">Ações</th></tr></thead>
                    <tbody>
                      {(m.documentos || []).map((d) => (
                        <tr key={d.id}>
                          <td>
                            <div className="fw-semibold small">{d.titulo}</div>
                            <div className="small texto-suave">{d.nome_original || d.mime || ''}</div>
                          </td>
                          <td className="small">{TIPOS_DOC.find((t) => t.valor === d.tipo)?.rotulo || d.tipo}</td>
                          <td className="small">{d.tamanho_bytes ? formatarBytes(d.tamanho_bytes) : '—'}</td>
                          <td className="small">{formatarDataHora(d.criado_em)}</td>
                          <td className="text-end">
                            <div className="d-flex gap-1 justify-content-end">
                              <a href={d.arquivo_url} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline-sigep" title="Abrir documento">
                                <i className="bi bi-box-arrow-up-right" />
                              </a>
                              {podeEditar ? (
                                <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado} title="Remover documento" onClick={() => removerDocumento(d)}>
                                  <i className="bi bi-trash" />
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {podeEditar ? (
                <form onSubmit={enviarDocumento} className="border-top mt-3 pt-3">
                  <div className="row g-2 align-items-end">
                    <Campo rotulo="Arquivo" className="col-md-4 mb-0" dica="PDF, PNG, JPEG ou WebP até 15 MB.">
                      <input ref={arquivoRef} type="file" className="form-control" accept="application/pdf,image/png,image/jpeg,image/webp" />
                    </Campo>
                    <Campo rotulo="Título" className="col-md-4 mb-0">
                      <input className="form-control" maxLength={200} value={doc.titulo} placeholder="Ex.: Parecer da Comissão"
                        onChange={(e) => setDoc((f) => ({ ...f, titulo: e.target.value }))} />
                    </Campo>
                    <Campo rotulo="Tipo" className="col-md-2 mb-0">
                      <SelectIcone valor={doc.tipo} aoMudar={(v) => setDoc((f) => ({ ...f, tipo: v }))} opcoes={TIPOS_DOC} />
                    </Campo>
                    <div className="col-md-2 d-grid">
                      <button type="submit" className="btn btn-sigep" disabled={ocupado}>
                        <i className="bi bi-upload me-1" /> Anexar
                      </button>
                    </div>
                  </div>
                </form>
              ) : null}
            </div>
          </div>
        </div>

        <div className="col-xl-5">
          {/* VOTAÇÕES */}
          <div className="sigep-card mb-3">
            <div className="sigep-card-header"><h5>Votações desta matéria</h5></div>
            <div className="sigep-card-body">
              {(m.votacoes || []).length === 0 ? (
                <div className="small texto-suave">Esta matéria ainda não foi submetida a votação.</div>
              ) : (
                <div className="d-flex flex-column gap-2">
                  {(m.votacoes || []).map((v) => (
                    <div key={v.id} className="border rounded-3 p-2">
                      <div className="d-flex justify-content-between align-items-start gap-2">
                        <div className="small fw-semibold">{v.titulo}</div>
                        <StatusBadge valor={v.status} rotulo={rotulo('votacaoStatus', v.status)} />
                      </div>
                      <div className="small texto-suave mt-1">
                        {rotulo('modalidade', v.modalidade)} · {v.turno}º turno{v.secreta ? ' · secreta' : ''}
                        {v.resultado ? <> · Resultado: <strong>{rotulo('resultado', v.resultado)}</strong></> : null}
                      </div>
                      {v.resultado ? (
                        <div className="small texto-suave">SIM {v.sim ?? 0} · NÃO {v.nao ?? 0} · ABST. {v.abstencao ?? 0} · Total {v.total_votos ?? 0}</div>
                      ) : null}
                      {v.encerrada_em ? <div className="small texto-suave">Encerrada em {formatarDataHora(v.encerrada_em)}</div> : null}
                      {podeVerVotacoes ? (
                        <Link to={`/admin/votacoes?detalhe=${v.id}`} className="btn btn-sm btn-outline-sigep mt-2">
                          <i className="bi bi-eye me-1" /> Detalhes da votação
                        </Link>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="sigep-card">
            <div className="sigep-card-header"><h5>Informações</h5></div>
            <div className="sigep-card-body small">
              <div className="d-flex justify-content-between py-1"><span className="texto-suave">Protocolo</span><span>{m.tipo_sigla} {m.numero}/{m.ano}</span></div>
              <div className="d-flex justify-content-between py-1"><span className="texto-suave">Criada em</span><span>{formatarDataHora(m.criado_em)}</span></div>
              <div className="d-flex justify-content-between py-1"><span className="texto-suave">Atualizada em</span><span>{formatarDataHora(m.atualizado_em)}</span></div>
            </div>
          </div>
        </div>
      </div>

      <ModalBase
        aberto={modalEditar}
        titulo={`Editar ${m.tipo_sigla} ${m.numero}/${m.ano}`}
        aoFechar={() => setModalEditar(false)}
        bloqueado={ocupado}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModalEditar(false)}>Cancelar</button>
            <button type="submit" form="form-editar-materia" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Salvando...' : 'Salvar alterações'}</button>
          </>
        )}
      >
        <form id="form-editar-materia" onSubmit={salvarEdicao}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Ementa" className="col-12" obrigatorio>
              <textarea className="form-control" rows="3" maxLength={2000} value={formEditar.ementa}
                onChange={(e) => setFormEditar((f) => ({ ...f, ementa: e.target.value }))} />
            </Campo>
            <Campo rotulo="Texto integral" className="col-12">
              <textarea className="form-control" rows="5" value={formEditar.textoIntegral}
                onChange={(e) => setFormEditar((f) => ({ ...f, textoIntegral: e.target.value }))} />
            </Campo>
            <Campo rotulo="Data de apresentação" className="col-md-4">
              <input type="date" className="form-control" value={formEditar.dataApresentacao}
                onChange={(e) => setFormEditar((f) => ({ ...f, dataApresentacao: e.target.value }))} />
            </Campo>
            <Campo rotulo="Comissão" className="col-md-4">
              <SelectIcone valor={formEditar.comissaoId} aoMudar={(v) => setFormEditar((f) => ({ ...f, comissaoId: v }))} placeholder="Nenhuma"
                opcoes={comissoes.map((c) => ({ valor: c.id, rotulo: `${c.sigla} — ${c.nome}` }))} />
            </Campo>
            <Campo rotulo="Situação" className="col-md-4" dica="Situações definidas por votação são protegidas.">
              <SelectIcone valor={formEditar.situacao} aoMudar={(v) => setFormEditar((f) => ({ ...f, situacao: v }))}
                opcoes={SITUACOES_MATERIA.map((s) => ({ valor: s, rotulo: rotulo('materiaSituacao', s) }))} />
            </Campo>
          </div>
        </form>
      </ModalBase>
    </div>
  );
}

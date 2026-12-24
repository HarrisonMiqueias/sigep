import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarDataHora } from '../../utils/format.js';
import { Carregando, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, SelectIcone } from '../../components/Ui.jsx';

const MODULOS_AUDITORIA = [
  'auth', 'usuarios', 'perfis', 'vereadores', 'partidos', 'legislaturas', 'mesa', 'comissoes',
  'sessoes', 'presenca', 'pauta', 'materias', 'votacoes', 'discursos', 'dispositivos',
  'painel', 'relatorios', 'configuracoes', 'arquivos', 'sistema',
];

const FILTRO_VAZIO = {
  dataInicio: '', dataFim: '', sessaoId: '', legislaturaId: '', vereadorId: '', partidoId: '',
  situacao: '', votacaoId: '', materiaId: '', ano: '', tipoMateriaId: '', usuarioId: '',
  modulo: '', entidade: '', texto: '', statusPauta: '',
};

const FORMATOS = [
  { formato: 'csv', rotulo: 'CSV', icone: 'bi-filetype-csv' },
  { formato: 'xlsx', rotulo: 'XLSX', icone: 'bi-file-earmark-excel' },
  { formato: 'pdf', rotulo: 'PDF', icone: 'bi-file-earmark-pdf' },
];

function formatarCelula(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

async function mensagemErroBlob(err, padrao) {
  const data = err?.response?.data;
  if (data && typeof data.text === 'function') {
    try {
      const txt = await data.text();
      const json = JSON.parse(txt);
      if (json?.erro?.mensagem) return json.erro.mensagem;
    } catch { /* usa padrão */ }
  }
  return mensagemErro(err, padrao);
}

function nomeArquivoResposta(headers, tipo, formato) {
  const disp = headers?.['content-disposition'] || headers?.['Content-Disposition'] || '';
  const m = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disp);
  if (m?.[1]) {
    try { return decodeURIComponent(m[1].replace(/"/g, '')); } catch { return m[1].replace(/"/g, ''); }
  }
  const d = new Date().toISOString().slice(0, 10);
  return `${tipo}-${d}.${formato}`;
}

export default function Relatorios() {
  const { temPermissao } = useAuth();
  const podeExportar = temPermissao('relatorios.exportar');

  const [catalogo, setCatalogo] = useState([]);
  const [tipo, setTipo] = useState('');
  const [filtros, setFiltros] = useState(FILTRO_VAZIO);
  const [mostrarFiltros, setMostrarFiltros] = useState(true);
  const [rel, setRel] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [exportando, setExportando] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');

  const [aux, setAux] = useState({
    sessoes: [], vereadores: [], partidos: [], legislaturas: [], votacoes: [], tiposMaterias: [], materias: [],
  });

  const debounce = useRef(null);

  useEffect(() => {
    api.get('/relatorios/catalogo')
      .then(({ data }) => {
        const itens = data.itens || [];
        setCatalogo(itens);
        if (itens.length) setTipo(itens[0].tipo);
      })
      .catch((e) => setErro(mensagemErro(e, 'Não foi possível carregar o catálogo de relatórios.')))
      .finally(() => setCarregando(false));
  }, []);

  useEffect(() => {
    Promise.all([
      api.get('/sessoes', { params: { limite: 100 } }).catch(() => ({ data: { itens: [] } })),
      temPermissao('vereadores.ver') ? api.get('/vereadores', { params: { limite: 200 } }).catch(() => ({ data: { itens: [] } })) : Promise.resolve({ data: { itens: [] } }),
      api.get('/partidos', { params: { limite: 100 } }).catch(() => ({ data: { itens: [] } })),
      api.get('/legislaturas').catch(() => ({ data: { itens: [] } })),
      api.get('/votacoes').catch(() => ({ data: { itens: [] } })),
      api.get('/tipos-materias').catch(() => ({ data: { itens: [] } })),
      temPermissao('materias.ver') ? api.get('/materias', { params: { limite: 100 } }).catch(() => ({ data: { itens: [] } })) : Promise.resolve({ data: { itens: [] } }),
    ]).then(([rs, rv, rp, rl, rvt, rtm, rm]) => {
      setAux({
        sessoes: rs.data.itens || [],
        vereadores: rv.data.itens || [],
        partidos: rp.data.itens || [],
        legislaturas: rl.data.itens || [],
        votacoes: rvt.data.itens || [],
        tiposMaterias: rtm.data.itens || [],
        materias: rm.data.itens || [],
      });
    });
  }, [temPermissao]);

  const definicao = useMemo(() => catalogo.find((c) => c.tipo === tipo) || null, [catalogo, tipo]);

  const paramsFiltro = useCallback(() => {
    const params = {};
    for (const [k, v] of Object.entries(filtros)) {
      if (v !== '' && v !== null && v !== undefined) params[k] = String(v).trim();
    }
    return params;
  }, [filtros]);

  const gerar = useCallback(async () => {
    if (!tipo) return;
    setGerando(true);
    setErro(''); setAviso('');
    try {
      const { data } = await api.get(`/relatorios/${tipo}`, { params: paramsFiltro() });
      setRel(data);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível gerar o relatório.'));
      setRel(null);
    } finally {
      setGerando(false);
    }
  }, [tipo, paramsFiltro]);

  useEffect(() => {
    if (!tipo) return undefined;
    setRel(null);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => { gerar(); }, 120);
    return () => { if (debounce.current) clearTimeout(debounce.current); };
  }, [tipo, gerar]);

  const alterarFiltro = (campo, valor) => {
    setFiltros((f) => ({ ...f, [campo]: valor }));
  };

  const limparFiltros = () => setFiltros(FILTRO_VAZIO);

  const exportar = async (formato) => {
    if (!tipo) return;
    if (!podeExportar) { setErro('Você não possui permissão para exportar relatórios.'); return; }
    setExportando(formato);
    setErro(''); setAviso('');
    try {
      const params = { ...paramsFiltro(), formato, download: '1' };
      const resposta = await api.get(`/relatorios/${tipo}`, { params, responseType: 'blob' });
      const nome = nomeArquivoResposta(resposta.headers, tipo, formato);
      const blob = new Blob([resposta.data]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nome;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setAviso(`Relatório exportado em ${formato.toUpperCase()}: ${nome}`);
    } catch (e) {
      setErro(await mensagemErroBlob(e, `Não foi possível exportar o relatório em ${formato.toUpperCase()}.`));
    } finally {
      setExportando('');
    }
  };

  const colunas = rel?.colunas || definicao?.colunas || [];
  const linhas = rel?.linhas || [];

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Relatórios</h1>
          <p>Relatórios oficiais do plenário com dados reais do PostgreSQL, visualização em tela e exportação em PDF, XLSX e CSV.</p>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <button type="button" className="btn btn-outline-sigep btn-sm" disabled={gerando} onClick={gerar}>
            <i className={`bi ${gerando ? 'bi-hourglass-split' : 'bi-arrow-clockwise'} me-1`} /> Atualizar
          </button>
        </div>
      </div>

      <Feedback erro={erro} sucesso={aviso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setAviso('')} />

      {carregando ? <Carregando texto="Carregando catálogo de relatórios..." /> : null}

      {!carregando ? (
        <div className="row g-3">
          <div className="col-xl-3">
            <div className="sigep-card">
              <div className="sigep-card-header"><h5>Catálogo de relatórios</h5></div>
              <div className="sigep-card-body p-2">
                <div className="d-flex flex-column gap-1">
                  {catalogo.map((c) => (
                    <button
                      key={c.tipo}
                      type="button"
                      onClick={() => { setTipo(c.tipo); setAviso(''); setErro(''); }}
                      className={`btn btn-sm text-start ${c.tipo === tipo ? 'btn-sigep' : 'btn-outline-secondary'}`}
                      style={{ whiteSpace: 'normal' }}
                    >
                      <span className="fw-semibold d-block">{c.nome}</span>
                      <span className={`small d-block ${c.tipo === tipo ? 'text-white-50' : 'texto-suave'}`} style={{ lineHeight: 1.25 }}>{c.descricao}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="col-xl-9">
            {definicao ? (
              <div className="sigep-card mb-3">
                <div className="sigep-card-header d-flex justify-content-between align-items-center gap-2 flex-wrap">
                  <h5 className="mb-0">{definicao.nome}</h5>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setMostrarFiltros((v) => !v)}>
                    <i className={`bi ${mostrarFiltros ? 'bi-chevron-up' : 'bi-filter'} me-1`} />
                    {mostrarFiltros ? 'Ocultar filtros' : 'Filtros'}
                  </button>
                </div>
                <div className="sigep-card-body">
                  <p className="small texto-suave mb-2">{definicao.descricao}</p>
                  {mostrarFiltros ? (
                    <div className="row g-2">
                      <Campo rotulo="Data inicial" className="col-md-3">
                        <input type="date" className="form-control form-control-sm" value={filtros.dataInicio}
                          onChange={(e) => alterarFiltro('dataInicio', e.target.value)} />
                      </Campo>
                      <Campo rotulo="Data final" className="col-md-3">
                        <input type="date" className="form-control form-control-sm" value={filtros.dataFim}
                          onChange={(e) => alterarFiltro('dataFim', e.target.value)} />
                      </Campo>
                      <Campo rotulo="Ano" className="col-md-2">
                        <input type="number" min="2000" max="2100" className="form-control form-control-sm" value={filtros.ano}
                          placeholder="Todos" onChange={(e) => alterarFiltro('ano', e.target.value)} />
                      </Campo>
                      <Campo rotulo="Sessão" className="col-md-4">
                        <SelectIcone valor={filtros.sessaoId} aoMudar={(v) => alterarFiltro('sessaoId', v)} placeholder="Todas"
                          opcoes={aux.sessoes.map((s) => ({ valor: s.id, rotulo: `${s.tipo_sigla || 'Sessão'} ${s.numero}/${s.ano} — ${s.data}` }))} />
                      </Campo>
                      <Campo rotulo="Legislatura" className="col-md-4">
                        <SelectIcone valor={filtros.legislaturaId} aoMudar={(v) => alterarFiltro('legislaturaId', v)} placeholder="Todas"
                          opcoes={aux.legislaturas.map((l) => ({ valor: l.id, rotulo: `${l.numero}ª (${l.ano_inicio}-${l.ano_fim})` }))} />
                      </Campo>
                      <Campo rotulo="Partido" className="col-md-4">
                        <SelectIcone valor={filtros.partidoId} aoMudar={(v) => alterarFiltro('partidoId', v)} placeholder="Todos"
                          opcoes={aux.partidos.map((p) => ({ valor: p.id, rotulo: `${p.sigla} — ${p.nome}` }))} />
                      </Campo>
                      <Campo rotulo="Vereador / Parlamentar" className="col-md-4">
                        <SelectIcone valor={filtros.vereadorId} aoMudar={(v) => alterarFiltro('vereadorId', v)} placeholder="Todos"
                          opcoes={aux.vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))} />
                      </Campo>
                      <Campo rotulo="Votação" className="col-md-6">
                        <SelectIcone valor={filtros.votacaoId} aoMudar={(v) => alterarFiltro('votacaoId', v)} placeholder="Todas"
                          opcoes={aux.votacoes.map((v) => ({ valor: v.id, rotulo: `${v.titulo} (${v.sessao_numero}/${v.sessao_ano})` }))} />
                      </Campo>
                      <Campo rotulo="Matéria" className="col-md-6">
                        <SelectIcone valor={filtros.materiaId} aoMudar={(v) => alterarFiltro('materiaId', v)} placeholder="Todas"
                          opcoes={aux.materias.map((m) => ({ valor: m.id, rotulo: `${m.tipo_sigla} ${m.numero}/${m.ano} — ${String(m.ementa || '').slice(0, 55)}` }))} />
                      </Campo>
                      <Campo rotulo="Tipo de matéria" className="col-md-4">
                        <SelectIcone valor={filtros.tipoMateriaId} aoMudar={(v) => alterarFiltro('tipoMateriaId', v)} placeholder="Todos"
                          opcoes={aux.tiposMaterias.map((t) => ({ valor: t.id, rotulo: `${t.sigla} — ${t.nome}` }))} />
                      </Campo>
                      <Campo rotulo="Situação / status" className="col-md-4" dica="Ex.: presente, sim, ativo, aprovada, falha... (conforme o relatório)">
                        <input className="form-control form-control-sm" maxLength={60} value={filtros.situacao}
                          onChange={(e) => alterarFiltro('situacao', e.target.value)} />
                      </Campo>
                      <Campo rotulo="Status da pauta" className="col-md-4">
                        <SelectIcone valor={filtros.statusPauta} aoMudar={(v) => alterarFiltro('statusPauta', v)} placeholder="Todos"
                          opcoes={[{ valor: 'rascunho', rotulo: 'Rascunho' }, { valor: 'publicada', rotulo: 'Publicada' }]} />
                      </Campo>
                      <Campo rotulo="Módulo (auditoria/ocorrências)" className="col-md-4">
                        <SelectIcone valor={filtros.modulo} aoMudar={(v) => alterarFiltro('modulo', v)} placeholder="Todos"
                          opcoes={MODULOS_AUDITORIA.map((m) => ({ valor: m, rotulo: m }))} />
                      </Campo>
                      <Campo rotulo="Entidade" className="col-md-4">
                        <input className="form-control form-control-sm" maxLength={80} value={filtros.entidade}
                          placeholder="Ex.: votacao, sessao" onChange={(e) => alterarFiltro('entidade', e.target.value)} />
                      </Campo>
                      <Campo rotulo="Texto livre" className="col-md-4" dica="Busca textual conforme o relatório">
                        <input className="form-control form-control-sm" maxLength={120} value={filtros.texto}
                          onChange={(e) => alterarFiltro('texto', e.target.value)} />
                      </Campo>
                      <div className="col-12 d-flex gap-2 align-items-end">
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={limparFiltros}>
                          <i className="bi bi-eraser me-1" /> Limpar filtros
                        </button>
                        <button type="button" className="btn btn-sm btn-sigep" disabled={gerando} onClick={gerar}>
                          <i className={`bi ${gerando ? 'bi-hourglass-split' : 'bi-search'} me-1`} /> {gerando ? 'Gerando...' : 'Gerar agora'}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="sigep-card">
              <div className="sigep-card-header d-flex justify-content-between align-items-center gap-2 flex-wrap">
                <h5 className="mb-0">Resultado</h5>
                <div className="d-flex gap-2 flex-wrap">
                  {FORMATOS.map((f) => (
                    <button
                      key={f.formato}
                      type="button"
                      className="btn btn-sm btn-outline-sigep"
                      disabled={!podeExportar || !rel || Boolean(exportando)}
                      onClick={() => exportar(f.formato)}
                      title={podeExportar ? `Exportar em ${f.rotulo}` : 'Seu perfil não possui permissão para exportar relatórios'}
                    >
                      <i className={`bi ${exportando === f.formato ? 'bi-hourglass-split' : f.icone} me-1`} />
                      {exportando === f.formato ? 'Exportando...' : f.rotulo}
                    </button>
                  ))}
                </div>
              </div>
              <div className="sigep-card-body">
                {!podeExportar ? (
                  <div className="small texto-suave mb-2"><i className="bi bi-lock me-1" />Exportação indisponível: seu perfil não possui a permissão <code>relatorios.exportar</code>.</div>
                ) : null}

                {gerando && !rel ? <Carregando texto="Gerando relatório..." /> : null}

                {rel ? (
                  <>
                    <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap mb-3">
                      <div className="small">
                        <div className="fw-semibold">{rel.nome}</div>
                        <div className="texto-suave">
                          Gerado em {formatarDataHora(rel.geradoEm)}
                          {rel.instituicao ? ` · ${rel.instituicao}` : ''}
                          {rel.periodo?.dataInicio || rel.periodo?.dataFim
                            ? ` · período ${rel.periodo.dataInicio || 'início'} a ${rel.periodo.dataFim || 'fim'}`
                            : ''}
                        </div>
                        {rel.filtros && Object.keys(rel.filtros).length ? (
                          <div className="texto-suave">
                            Filtros: {Object.entries(rel.filtros).map(([k, v]) => `${k}=${v}`).join(' · ')}
                          </div>
                        ) : null}
                      </div>
                      <span className="etiqueta etiqueta-info">{rel.totalLinhas} registro(s)</span>
                    </div>

                    {rel.resumo ? (
                      <div className="border rounded-3 p-2 mb-3 small">
                        <div className="fw-semibold mb-1">Resumo</div>
                        <div className="texto-quebra mono" style={{ fontSize: '.75rem' }}>{JSON.stringify(rel.resumo)}</div>
                      </div>
                    ) : null}

                    {linhas.length === 0 ? (
                      <Vazio icone="bi-clipboard-data" titulo="Nenhum registro para os filtros informados">
                        Ajuste o período ou os filtros e gere novamente.
                      </Vazio>
                    ) : (
                      <div className="table-responsive border rounded-3" style={{ maxHeight: 560 }}>
                        <table className="table table-sm table-hover tabela-compacta align-middle mb-0">
                          <thead className="sticky-top bg-white">
                            <tr>
                              {colunas.map((c) => (
                                <th key={c.chave} className={c.alinhamento === 'right' ? 'text-end' : c.alinhamento === 'center' ? 'text-center' : ''}>
                                  {c.titulo}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {linhas.map((linha, idx) => (
                              <tr key={idx}>
                                {colunas.map((c) => {
                                  const valor = formatarCelula(linha[c.chave]);
                                  return (
                                    <td
                                      key={c.chave}
                                      className={`small ${c.alinhamento === 'right' ? 'text-end mono' : c.alinhamento === 'center' ? 'text-center' : ''}`}
                                      style={{ whiteSpace: 'nowrap', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis' }}
                                      title={valor}
                                    >
                                      {valor || <span className="texto-suave">—</span>}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : (!gerando ? (
                  <Vazio icone="bi-file-earmark-bar-graph" titulo="Selecione um relatório no catálogo ao lado" />
                ) : null)}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

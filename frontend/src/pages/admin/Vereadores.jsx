import { useCallback, useEffect, useRef, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarData, isoParaInput, rotulo } from '../../utils/format.js';
import { Carregando, Paginacao, Pessoa, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';

const FORM_VAZIO = {
  nomeCompleto: '', nomeParlamentar: '', cpf: '', email: '', telefone: '', dataNascimento: '',
  situacao: 'ativo', observacao: '', fotoUrl: '',
};
const VINCULO_VAZIO = { legislaturaId: '', partidoId: '', vagaNumero: '', numeroPartido: '', situacao: 'exercicio', dataInicio: '' };
const SITUACOES_VINCULO = [
  { valor: 'exercicio', rotulo: 'Em exercício' },
  { valor: 'licenciado', rotulo: 'Licenciado' },
  { valor: 'afastado', rotulo: 'Afastado' },
  { valor: 'suplente', rotulo: 'Suplente' },
];
const SITUACOES_VEREADOR = [
  { valor: 'ativo', rotulo: 'Ativo' },
  { valor: 'licenciado', rotulo: 'Licenciado' },
  { valor: 'afastado', rotulo: 'Afastado' },
  { valor: 'encerrado', rotulo: 'Encerrado' },
];

export default function Vereadores() {
  const { temPermissao } = useAuth();
  const podeCriar = temPermissao('vereadores.criar');
  const podeEditar = temPermissao('vereadores.editar');
  const podeExcluir = temPermissao('vereadores.excluir');
  const podeVerCpf = temPermissao('vereadores.ver_cpf');
  const podeEnviarFoto = temPermissao('arquivos.enviar');

  const [lista, setLista] = useState({ itens: [], total: 0, totalPaginas: 1 });
  const [filtros, setFiltros] = useState({ texto: '', situacao: '', partidoId: '', legislaturaId: '' });
  const [pagina, setPagina] = useState(1);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [partidos, setPartidos] = useState([]);
  const [legislaturas, setLegislaturas] = useState([]);
  const debounce = useRef(null);

  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(FORM_VAZIO);
  const [vinculo, setVinculo] = useState(VINCULO_VAZIO);
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [enviandoFoto, setEnviandoFoto] = useState(false);

  const [detalhe, setDetalhe] = useState(null);
  const [modalDetalhe, setModalDetalhe] = useState(false);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [cpfRevelado, setCpfRevelado] = useState('');
  const [novoVinculo, setNovoVinculo] = useState(VINCULO_VAZIO);
  const [mostrarNovoVinculo, setMostrarNovoVinculo] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const params = { pagina, limite: 12 };
      if (filtros.texto.trim()) params.texto = filtros.texto.trim();
      if (filtros.situacao) params.situacao = filtros.situacao;
      if (filtros.partidoId) params.partidoId = filtros.partidoId;
      if (filtros.legislaturaId) params.legislaturaId = filtros.legislaturaId;
      const { data } = await api.get('/vereadores', { params });
      setLista({ itens: data.itens || [], total: data.total || 0, totalPaginas: data.totalPaginas || 1 });
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar os vereadores.'));
    } finally {
      setCarregando(false);
    }
  }, [pagina, filtros]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    Promise.all([
      api.get('/partidos', { params: { limite: 100 } }).catch(() => ({ data: { itens: [] } })),
      api.get('/legislaturas').catch(() => ({ data: { itens: [] } })),
    ]).then(([rp, rl]) => {
      setPartidos(rp.data.itens || []);
      setLegislaturas(rl.data.itens || []);
    });
  }, []);

  const filtrar = (novo) => {
    setFiltros(novo);
    setPagina(1);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {}, 250);
  };

  const abrirNova = () => {
    setEditando(null);
    setForm(FORM_VAZIO);
    const legAtiva = legislaturas.find((l) => l.ativa);
    setVinculo({ ...VINCULO_VAZIO, legislaturaId: legAtiva?.id || legislaturas[0]?.id || '', dataInicio: new Date().toISOString().slice(0, 10) });
    setErroForm('');
    setModal(true);
  };

  const abrirEdicao = (v) => {
    setEditando(v);
    setForm({
      nomeCompleto: v.nome_completo || '', nomeParlamentar: v.nome_parlamentar || '', cpf: '',
      email: v.email || '', telefone: v.telefone || '', dataNascimento: isoParaInput(v.data_nascimento),
      situacao: v.situacao || 'ativo', observacao: v.observacao || '', fotoUrl: v.foto_url || '',
    });
    setErroForm('');
    setModal(true);
  };

  const enviarFoto = async (e) => {
    const arquivo = e.target.files?.[0];
    e.target.value = '';
    if (!arquivo) return;
    const tiposPermitidos = ['image/png', 'image/jpeg', 'image/webp', 'image/jpg', 'image/pjpeg'];
    const ext = (arquivo.name || '').toLowerCase().split('.').pop();
    const extPermitida = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
    if (!tiposPermitidos.includes(arquivo.type) && !extPermitida) {
      setErroForm('Formato não suportado. Use uma imagem PNG, JPG/JPEG ou WebP.');
      return;
    }
    if (arquivo.size > 3 * 1024 * 1024) {
      setErroForm('A imagem excede o limite de 3 MB. Reduza o tamanho e tente novamente.');
      return;
    }
    setErroForm('');
    setEnviandoFoto(true);
    try {
      const fd = new FormData();
      fd.append('foto', arquivo);
      const { data } = await api.post('/uploads/foto', fd);
      setForm((f) => ({ ...f, fotoUrl: data.url }));
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível enviar a foto.'));
    } finally {
      setEnviandoFoto(false);
    }
  };

  const salvar = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (form.nomeCompleto.trim().length < 5) { setErroForm('Informe o nome completo.'); return; }
    if (form.nomeParlamentar.trim().length < 2) { setErroForm('Informe o nome parlamentar.'); return; }
    if (!editando) {
      const cpfDig = form.cpf.replace(/\D/g, '');
      if (cpfDig.length !== 11) { setErroForm('Informe um CPF válido (11 dígitos).'); return; }
      if (vinculo.legislaturaId && vinculo.partidoId && !vinculo.vagaNumero) {
        setErroForm('Informe o número da vaga (cadeira) para o vínculo parlamentar, ou deixe legislatura/partido vazios.');
        return;
      }
    }
    setSalvando(true);
    try {
      const base = {
        nomeCompleto: form.nomeCompleto.trim(),
        nomeParlamentar: form.nomeParlamentar.trim(),
        fotoUrl: form.fotoUrl || null,
        email: form.email.trim() || null,
        telefone: form.telefone.trim() || null,
        dataNascimento: form.dataNascimento || null,
        situacao: form.situacao,
        observacao: form.observacao.trim() || null,
      };
      if (editando) {
        await api.put(`/vereadores/${editando.id}`, base);
        setSucesso('Vereador atualizado.');
      } else {
        const payload = { ...base, cpf: form.cpf.replace(/\D/g, '') };
        if (vinculo.legislaturaId && vinculo.partidoId) {
          payload.vinculo = {
            legislaturaId: vinculo.legislaturaId,
            partidoId: vinculo.partidoId,
            vagaNumero: Number(vinculo.vagaNumero),
            ...(vinculo.numeroPartido !== '' ? { numeroPartido: Number(vinculo.numeroPartido) } : {}),
            situacao: vinculo.situacao,
            dataInicio: vinculo.dataInicio || undefined,
          };
        }
        await api.post('/vereadores', payload);
        setSucesso('Vereador cadastrado.');
      }
      setModal(false);
      await carregar();
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível salvar o vereador.'));
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async (v) => {
    if (!window.confirm(`Excluir o vereador ${v.nome_parlamentar}?`)) return;
    setErro(''); setSucesso('');
    try {
      await api.delete(`/vereadores/${v.id}`);
      setSucesso('Vereador excluído.');
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível excluir o vereador.'));
    }
  };

  const carregarDetalhe = useCallback(async (id) => {
    setCarregandoDetalhe(true);
    try {
      const { data } = await api.get(`/vereadores/${id}`);
      setDetalhe(data);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar o vereador.'));
    } finally {
      setCarregandoDetalhe(false);
    }
  }, []);

  const abrirDetalhe = async (v) => {
    setDetalhe(null);
    setCpfRevelado('');
    setMostrarNovoVinculo(false);
    setNovoVinculo({ ...VINCULO_VAZIO, legislaturaId: legislaturas.find((l) => l.ativa)?.id || legislaturas[0]?.id || '', dataInicio: new Date().toISOString().slice(0, 10) });
    setModalDetalhe(true);
    await carregarDetalhe(v.id);
  };

  const revelarCpf = async () => {
    if (!detalhe) return;
    try {
      const { data } = await api.get(`/vereadores/${detalhe.id}/cpf`);
      setCpfRevelado(data.cpf_formatado || data.cpf || '');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível consultar o CPF.'));
    }
  };

  const adicionarVinculo = async () => {
    if (!novoVinculo.legislaturaId || !novoVinculo.partidoId || !novoVinculo.vagaNumero) {
      setErro('Informe legislatura, partido e número da vaga para adicionar o vínculo.');
      return;
    }
    setErro(''); setSucesso('');
    try {
      await api.post(`/vereadores/${detalhe.id}/vinculos`, {
        legislaturaId: novoVinculo.legislaturaId,
        partidoId: novoVinculo.partidoId,
        vagaNumero: Number(novoVinculo.vagaNumero),
        ...(novoVinculo.numeroPartido !== '' ? { numeroPartido: Number(novoVinculo.numeroPartido) } : {}),
        situacao: novoVinculo.situacao,
        dataInicio: novoVinculo.dataInicio || undefined,
      });
      setSucesso('Vínculo parlamentar adicionado.');
      setMostrarNovoVinculo(false);
      await Promise.all([carregarDetalhe(detalhe.id), carregar()]);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível adicionar o vínculo.'));
    }
  };

  const encerrarVinculo = async (vinc) => {
    const dataFim = window.prompt('Data de encerramento do vínculo (AAAA-MM-DD):', new Date().toISOString().slice(0, 10));
    if (dataFim === null) return;
    setErro(''); setSucesso('');
    try {
      await api.post(`/vinculos/${vinc.id}/encerrar`, { dataFim: dataFim.trim() || undefined });
      setSucesso('Vínculo encerrado.');
      await Promise.all([carregarDetalhe(detalhe.id), carregar()]);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível encerrar o vínculo.'));
    }
  };

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Vereadores</h1>
          <p>Cadastro dos parlamentares, vínculos partidários e histórico por legislatura.</p>
        </div>
        {podeCriar ? (
          <button type="button" className="btn btn-sigep" onClick={abrirNova}><i className="bi bi-plus-lg me-1" /> Novo vereador</button>
        ) : null}
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4">
              <label className="form-label small fw-semibold mb-1">Buscar</label>
              <input className="form-control" placeholder="Nome, nome parlamentar, e-mail..." value={filtros.texto}
                onChange={(e) => filtrar({ ...filtros, texto: e.target.value })} />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold mb-1">Situação</label>
              <SelectIcone valor={filtros.situacao} aoMudar={(v) => filtrar({ ...filtros, situacao: v })} placeholder="Todas"
                opcoes={SITUACOES_VEREADOR} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold mb-1">Partido</label>
              <SelectIcone valor={filtros.partidoId} aoMudar={(v) => filtrar({ ...filtros, partidoId: v })} placeholder="Todos"
                opcoes={partidos.map((p) => ({ valor: p.id, rotulo: `${p.sigla} — ${p.nome}` }))} />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold mb-1">Legislatura</label>
              <SelectIcone valor={filtros.legislaturaId} aoMudar={(v) => filtrar({ ...filtros, legislaturaId: v })} placeholder="Todas"
                opcoes={legislaturas.map((l) => ({ valor: l.id, rotulo: `${l.numero}ª (${l.ano_inicio}-${l.ano_fim})` }))} />
            </div>
            <div className="col-md-1 d-grid">
              <button type="button" className="btn btn-outline-secondary" title="Atualizar" onClick={carregar}><i className="bi bi-arrow-clockwise" /></button>
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !lista.itens.length ? <div className="p-4"><Carregando texto="Carregando vereadores..." /></div> : null}
          {!carregando && lista.itens.length === 0 ? (
            <Vazio icone="bi-people" titulo="Nenhum vereador encontrado">
              {podeCriar ? 'Clique em “Novo vereador” para iniciar o cadastro.' : 'Ajuste os filtros de busca.'}
            </Vazio>
          ) : null}
          {lista.itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th>Parlamentar</th>
                  <th>Partido / Legislatura</th>
                  <th>Contato</th>
                  <th>Situação</th>
                  <th className="text-end">Ações</th>
                </tr>
              </thead>
              <tbody>
                {lista.itens.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <Pessoa nome={v.nome_parlamentar} sub={v.nome_completo} fotoUrl={v.foto_url} />
                      {v.cpf_mascarado ? <div className="small texto-suave mt-1 ms-1">CPF: {v.cpf_mascarado}</div> : null}
                    </td>
                    <td className="small">
                      {v.partido_sigla ? (
                        <div className="fw-semibold">
                          {v.partido_cor ? <span className="d-inline-block rounded-circle me-1" style={{ width: 9, height: 9, background: v.partido_cor }} /> : null}
                          {v.partido_sigla} <span className="texto-suave fw-normal">· {v.partido_nome}</span>
                        </div>
                      ) : <div className="texto-suave">Sem vínculo ativo</div>}
                      {v.legislatura_numero ? <div className="texto-suave">Legislatura {v.legislatura_numero} · vaga {v.vaga_numero ?? '—'}</div> : null}
                    </td>
                    <td className="small">
                      <div>{v.email || <span className="texto-suave">—</span>}</div>
                      <div className="texto-suave">{v.telefone || ''}</div>
                      {v.usuario_email ? <div className="texto-suave"><i className="bi bi-person-badge me-1" />{v.usuario_email}</div> : null}
                    </td>
                    <td><StatusBadge valor={v.situacao} rotulo={rotulo('vereadorSituacao', v.situacao)} /></td>
                    <td className="text-end">
                      <div className="d-flex gap-1 justify-content-end flex-wrap">
                        <button type="button" className="btn btn-sm btn-outline-sigep" title="Detalhes" onClick={() => abrirDetalhe(v)}><i className="bi bi-eye" /></button>
                        {podeEditar ? <button type="button" className="btn btn-sm btn-outline-secondary" title="Editar" onClick={() => abrirEdicao(v)}><i className="bi bi-pencil" /></button> : null}
                        {podeExcluir ? <button type="button" className="btn btn-sm btn-outline-danger" title="Excluir" onClick={() => excluir(v)}><i className="bi bi-trash" /></button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>
      <Paginacao page={pagina} totalPaginas={lista.totalPaginas} aoMudar={setPagina} total={lista.total} limite={12} />

      {/* MODAL CADASTRO/EDIÇÃO */}
      <ModalBase
        aberto={modal}
        titulo={editando ? `Editar vereador — ${editando.nome_parlamentar}` : 'Novo vereador'}
        aoFechar={() => setModal(false)}
        bloqueado={salvando}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button>
            <button type="submit" form="form-vereador" className="btn btn-sigep" disabled={salvando || enviandoFoto}>
              {salvando ? 'Salvando...' : editando ? 'Salvar alterações' : 'Cadastrar vereador'}
            </button>
          </>
        )}
      >
        <form id="form-vereador" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2 align-items-center mb-3">
            <div className="col-auto">
              {form.fotoUrl ? (
                <span className="avatar avatar-grande" style={{ overflow: 'hidden' }}>
                  <img
                    src={form.fotoUrl}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                </span>
              ) : (
                <span className="avatar avatar-grande" aria-hidden="true"><i className="bi bi-person" /></span>
              )}
            </div>
            <div className="col">
              <label className="form-label small fw-semibold mb-1">Foto oficial</label>
              <input type="file" className="form-control form-control-sm" accept="image/png,image/jpeg,.jpg,.jpeg,image/webp"
                disabled={!podeEnviarFoto || enviandoFoto} onChange={enviarFoto} />
              <div className="form-text small">
                {enviandoFoto ? 'Enviando...' : podeEnviarFoto ? 'PNG, JPG/JPEG ou WebP até 3 MB. A imagem é validada pelo conteúdo real.' : 'Seu perfil não possui permissão para enviar arquivos.'}
              </div>
            </div>
            {form.fotoUrl ? (
              <div className="col-auto">
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setForm((f) => ({ ...f, fotoUrl: '' }))}>Remover</button>
              </div>
            ) : null}
          </div>
          <div className="row g-2">
            <Campo rotulo="Nome completo" className="col-md-7" obrigatorio>
              <input className="form-control" maxLength={200} value={form.nomeCompleto} onChange={(e) => setForm((f) => ({ ...f, nomeCompleto: e.target.value }))} />
            </Campo>
            <Campo rotulo="Nome parlamentar" className="col-md-5" obrigatorio>
              <input className="form-control" maxLength={120} value={form.nomeParlamentar} onChange={(e) => setForm((f) => ({ ...f, nomeParlamentar: e.target.value }))} />
            </Campo>
            {!editando ? (
              <Campo rotulo="CPF" className="col-md-4" obrigatorio dica="Armazenado criptografado; exibido apenas mascarado.">
                <input className="form-control mono" inputMode="numeric" maxLength={14} placeholder="000.000.000-00" value={form.cpf}
                  onChange={(e) => setForm((f) => ({ ...f, cpf: e.target.value }))} />
              </Campo>
            ) : null}
            <Campo rotulo="E-mail" className="col-md-4">
              <input type="email" className="form-control" maxLength={200} value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
            </Campo>
            <Campo rotulo="Telefone" className="col-md-4">
              <input className="form-control" maxLength={40} value={form.telefone} onChange={(e) => setForm((f) => ({ ...f, telefone: e.target.value }))} />
            </Campo>
            <Campo rotulo="Data de nascimento" className="col-md-4">
              <input type="date" className="form-control" value={form.dataNascimento} onChange={(e) => setForm((f) => ({ ...f, dataNascimento: e.target.value }))} />
            </Campo>
            <Campo rotulo="Situação" className="col-md-4">
              <SelectIcone valor={form.situacao} aoMudar={(v) => setForm((f) => ({ ...f, situacao: v }))} opcoes={SITUACOES_VEREADOR} />
            </Campo>
            <Campo rotulo="Observações" className="col-12">
              <textarea className="form-control" rows="2" maxLength={2000} value={form.observacao} onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))} />
            </Campo>
          </div>

          {!editando ? (
            <div className="border-top pt-3 mt-2">
              <div className="fw-semibold small mb-2"><i className="bi bi-diagram-3 me-1" />Vínculo parlamentar (opcional)</div>
              {vinculo.legislaturaId ? (
                <div className="row g-2">
                  <Campo rotulo="Legislatura" className="col-md-4">
                    <SelectIcone valor={vinculo.legislaturaId} aoMudar={(v) => setVinculo((x) => ({ ...x, legislaturaId: v }))} placeholder="Sem vínculo"
                      opcoes={legislaturas.map((l) => ({ valor: l.id, rotulo: `${l.numero}ª (${l.ano_inicio}-${l.ano_fim})` }))} />
                  </Campo>
                  <Campo rotulo="Partido" className="col-md-4">
                    <SelectIcone valor={vinculo.partidoId} aoMudar={(v) => setVinculo((x) => ({ ...x, partidoId: v }))} placeholder="Sem vínculo"
                      opcoes={partidos.map((p) => ({ valor: p.id, rotulo: `${p.sigla} — ${p.nome}` }))} />
                  </Campo>
                  <Campo rotulo="Vaga (cadeira)" className="col-md-2" obrigatorio>
                    <input type="number" min="1" className="form-control" value={vinculo.vagaNumero} onChange={(e) => setVinculo((x) => ({ ...x, vagaNumero: e.target.value }))} />
                  </Campo>
                  <Campo rotulo="Nº no partido" className="col-md-2">
                    <input type="number" min="1" className="form-control" value={vinculo.numeroPartido} placeholder="Automático"
                      onChange={(e) => setVinculo((x) => ({ ...x, numeroPartido: e.target.value }))} />
                  </Campo>
                  <Campo rotulo="Situação do vínculo" className="col-md-4">
                    <SelectIcone valor={vinculo.situacao} aoMudar={(v) => setVinculo((x) => ({ ...x, situacao: v }))} opcoes={SITUACOES_VINCULO} />
                  </Campo>
                  <Campo rotulo="Início do vínculo" className="col-md-4">
                    <input type="date" className="form-control" value={vinculo.dataInicio} onChange={(e) => setVinculo((x) => ({ ...x, dataInicio: e.target.value }))} />
                  </Campo>
                </div>
              ) : (
                <div className="small texto-suave">
                  Para incluir vínculo parlamentar, selecione legislatura e partido no painel de detalhes do vereador após cadastrar.
                </div>
              )}
            </div>
          ) : null}
        </form>
      </ModalBase>

      {/* MODAL DETALHE */}
      <ModalBase
        aberto={modalDetalhe}
        titulo={detalhe ? `${detalhe.nome_parlamentar} — detalhes` : 'Detalhes do vereador'}
        aoFechar={() => setModalDetalhe(false)}
        tamanho="lg"
        rodape={<button type="button" className="btn btn-outline-secondary" onClick={() => setModalDetalhe(false)}>Fechar</button>}
      >
        {carregandoDetalhe && !detalhe ? <Carregando texto="Carregando detalhes..." /> : null}
        {detalhe ? (
          <>
            <div className="d-flex align-items-center gap-3 mb-3 flex-wrap">
              <Pessoa nome={detalhe.nome_parlamentar} sub={detalhe.nome_completo} fotoUrl={detalhe.foto_url} grande />
              <div className="ms-auto d-flex align-items-center gap-2 flex-wrap">
                <StatusBadge valor={detalhe.situacao} rotulo={rotulo('vereadorSituacao', detalhe.situacao)} />
                <span className="small texto-suave">CPF: <strong className="mono">{cpfRevelado || detalhe.cpf_mascarado || '—'}</strong></span>
                {podeVerCpf && !cpfRevelado ? (
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={revelarCpf}><i className="bi bi-eye me-1" /> Revelar CPF</button>
                ) : null}
              </div>
            </div>
            <div className="row g-2 small mb-3">
              <div className="col-md-4"><strong>E-mail:</strong> {detalhe.email || '—'}</div>
              <div className="col-md-4"><strong>Telefone:</strong> {detalhe.telefone || '—'}</div>
              <div className="col-md-4"><strong>Nascimento:</strong> {formatarData(detalhe.data_nascimento)}</div>
              {detalhe.observacao ? <div className="col-12"><strong>Observações:</strong> {detalhe.observacao}</div> : null}
              {detalhe.usuario ? <div className="col-12"><strong>Usuário vinculado:</strong> {detalhe.usuario.nome} ({detalhe.usuario.email}) — {detalhe.usuario.ativo ? 'ativo' : 'inativo'}</div> : null}
            </div>

            <div className="d-flex justify-content-between align-items-center mb-2">
              <h6 className="fw-bold mb-0"><i className="bi bi-diagram-3 me-1" />Vínculos parlamentares</h6>
              {podeEditar && !mostrarNovoVinculo ? (
                <button type="button" className="btn btn-sm btn-outline-sigep" onClick={() => setMostrarNovoVinculo(true)}><i className="bi bi-plus-lg me-1" /> Novo vínculo</button>
              ) : null}
            </div>
            {(detalhe.vinculos || []).length === 0 ? (
              <div className="small texto-suave mb-2">Nenhum vínculo cadastrado.</div>
            ) : (
              <div className="table-responsive mb-2">
                <table className="table table-sm tabela-compacta align-middle mb-0">
                  <thead><tr><th>Legislatura</th><th>Partido</th><th>Vaga</th><th>Início / fim</th><th>Situação</th><th className="text-end">Ações</th></tr></thead>
                  <tbody>
                    {detalhe.vinculos.map((v) => (
                      <tr key={v.id}>
                        <td className="small">{v.legislatura_numero}ª ({v.ano_inicio}-{v.ano_fim})</td>
                        <td className="small"><strong>{v.partido_sigla}</strong> · {v.partido_nome}{v.substituto_de_nome ? <div className="texto-suave">Substituto de {v.substituto_de_nome}</div> : null}</td>
                        <td className="small">{v.vaga_numero}</td>
                        <td className="small">{formatarData(v.data_inicio)}{v.data_fim ? ` → ${formatarData(v.data_fim)}` : ' → atual'}</td>
                        <td className="small"><span className={`etiqueta ${v.data_fim ? 'etiqueta-neutra' : 'etiqueta-sucesso'}`}>{v.data_fim ? 'Encerrado' : rotulo('vereadorSituacao', detalhe.situacao)}</span></td>
                        <td className="text-end">
                          {podeEditar && !v.data_fim ? (
                            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => encerrarVinculo(v)} title="Encerrar vínculo"><i className="bi bi-x-circle" /></button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {mostrarNovoVinculo ? (
              <div className="border rounded-3 p-3 mb-2 bg-light">
                <div className="row g-2">
                  <Campo rotulo="Legislatura" className="col-md-4" obrigatorio>
                    <SelectIcone valor={novoVinculo.legislaturaId} aoMudar={(v) => setNovoVinculo((x) => ({ ...x, legislaturaId: v }))} placeholder="Selecione..."
                      opcoes={legislaturas.map((l) => ({ valor: l.id, rotulo: `${l.numero}ª (${l.ano_inicio}-${l.ano_fim})` }))} />
                  </Campo>
                  <Campo rotulo="Partido" className="col-md-4" obrigatorio>
                    <SelectIcone valor={novoVinculo.partidoId} aoMudar={(v) => setNovoVinculo((x) => ({ ...x, partidoId: v }))} placeholder="Selecione..."
                      opcoes={partidos.map((p) => ({ valor: p.id, rotulo: `${p.sigla} — ${p.nome}` }))} />
                  </Campo>
                  <Campo rotulo="Vaga (cadeira)" className="col-md-2" obrigatorio>
                    <input type="number" min="1" className="form-control" value={novoVinculo.vagaNumero} onChange={(e) => setNovoVinculo((x) => ({ ...x, vagaNumero: e.target.value }))} />
                  </Campo>
                  <Campo rotulo="Situação" className="col-md-2">
                    <SelectIcone valor={novoVinculo.situacao} aoMudar={(v) => setNovoVinculo((x) => ({ ...x, situacao: v }))} opcoes={SITUACOES_VINCULO} />
                  </Campo>
                  <Campo rotulo="Início" className="col-md-4">
                    <input type="date" className="form-control" value={novoVinculo.dataInicio} onChange={(e) => setNovoVinculo((x) => ({ ...x, dataInicio: e.target.value }))} />
                  </Campo>
                  <div className="col-md-8 d-flex align-items-end gap-2">
                    <button type="button" className="btn btn-sigep" onClick={adicionarVinculo}><i className="bi bi-check2 me-1" /> Adicionar vínculo</button>
                    <button type="button" className="btn btn-outline-secondary" onClick={() => setMostrarNovoVinculo(false)}>Cancelar</button>
                  </div>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </ModalBase>
    </div>
  );
}

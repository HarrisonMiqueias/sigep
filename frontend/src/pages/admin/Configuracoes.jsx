import { useCallback, useEffect, useRef, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarDataHora, rotulo } from '../../utils/format.js';
import { Aviso, Carregando } from '../../components/Comuns.jsx';
import { Campo, Feedback, SelectIcone } from '../../components/Ui.jsx';

const TIPOS_QUORUM = [
  { valor: 'maioria_absoluta', rotulo: 'Maioria absoluta dos membros' },
  { valor: 'maioria_qualificada', rotulo: 'Maioria qualificada (fração dos membros)' },
  { valor: 'numero_fixo', rotulo: 'Número fixo de parlamentares' },
];

const ABAS = [
  { id: 'instituicao', nome: 'Instituição', icone: 'bi-building' },
  { id: 'quorum', nome: 'Sessão e quórum', icone: 'bi-people' },
  { id: 'votacao', nome: 'Votação', icone: 'bi-check2-square' },
  { id: 'discurso', nome: 'Discursos', icone: 'bi-mic' },
  { id: 'painel', nome: 'Telão e painel', icone: 'bi-easel' },
  { id: 'seguranca', nome: 'Segurança e sistema', icone: 'bi-shield-lock' },
];

function normalizarQuorum(q) {
  const base = q || {};
  const tipo = base.tipo || 'maioria_absoluta';
  return {
    tipo,
    fracao: {
      numerador: Number(base.fracao?.numerador ?? 2),
      denominador: Number(base.fracao?.denominador ?? 3),
    },
    numero: Number(base.numero ?? 0),
  };
}

function montarForm(valores, painel) {
  const v = valores || {};
  const p = painel || {};
  return {
    instituicao: {
      nome: v.instituicao?.nome || '',
      sigla: v.instituicao?.sigla || '',
      municipio: v.instituicao?.municipio || '',
      uf: v.instituicao?.uf || '',
      brasao_url: v.instituicao?.brasao_url || '',
      logo_url: v.instituicao?.logo_url || '',
      endereco: v.instituicao?.endereco || '',
      telefone: v.instituicao?.telefone || '',
      email: v.instituicao?.email || '',
      site: v.instituicao?.site || '',
    },
    sessao: {
      quorum_abertura: normalizarQuorum(v.sessao?.quorum_abertura),
      quorum_deliberacao: normalizarQuorum(v.sessao?.quorum_deliberacao),
    },
    votacao: {
      tipo_maioria_padrao: v.votacao?.tipo_maioria_padrao || 'simples',
      base_calculo_padrao: v.votacao?.base_calculo_padrao || 'membros_legislatura',
      permitir_abstencao_padrao: v.votacao?.permitir_abstencao_padrao !== false,
      permitir_presidente_padrao: v.votacao?.permitir_presidente_padrao !== false,
      desempate_padrao: v.votacao?.desempate_padrao || 'rejeicao',
    },
    discurso: {
      tempo_padrao_seg: Number(v.discurso?.tempo_padrao_seg ?? 600),
      alertas_seg: Array.isArray(v.discurso?.alertas_seg) ? v.discurso.alertas_seg.join(', ') : '60, 30',
      aparte_tempo_padrao_seg: Number(v.discurso?.aparte_tempo_padrao_seg ?? 60),
      solicitar_fala_tablet: v.discurso?.solicitar_fala_tablet !== false,
      solicitar_aparte_tablet: v.discurso?.solicitar_aparte_tablet !== false,
    },
    seguranca: {
      senha_minima_caracteres: Number(v.seguranca?.senha_minima_caracteres ?? 8),
    },
    sistema: {
      modo_demonstracao: Boolean(v.sistema?.modo_demonstracao),
      versao: v.sistema?.versao || '1.0.0',
    },
    painel: {
      nome_institucional: p.nome_institucional || '',
      brasao_url: p.brasao_url || '',
      logo_url: p.logo_url || '',
      cor_primaria: p.cor_primaria || '#0b2545',
      cor_secundaria: p.cor_secundaria || '#c9a227',
      cor_fundo: p.cor_fundo || '#07172e',
      cor_destaque: p.cor_destaque || '#e8b93a',
      layout_parlamentares: p.layout_parlamentares || 'grade',
      tempo_exibicao_resultado_seg: Number(p.tempo_exibicao_resultado_seg ?? 30),
      telas_automaticas: p.telas_automaticas !== false,
      resolucao: p.resolucao || 'auto',
      mostrar_fotos: p.mostrar_fotos !== false,
    },
  };
}

function CampoQuorum({ titulo, dica, valor, aoMudar }) {
  const atualizar = (patch) => aoMudar({ ...valor, ...patch });
  const atualizarFracao = (patch) => aoMudar({ ...valor, fracao: { ...valor.fracao, ...patch } });
  return (
    <div className="border rounded-3 p-3 mb-3">
      <div className="fw-semibold">{titulo}</div>
      <div className="small texto-suave mb-2">{dica}</div>
      <div className="row g-2 align-items-end">
        <Campo rotulo="Critério" className="col-md-5 mb-0">
          <SelectIcone valor={valor.tipo} aoMudar={(v) => atualizar({ tipo: v })} opcoes={TIPOS_QUORUM} />
        </Campo>
        {valor.tipo === 'maioria_qualificada' ? (
          <>
            <Campo rotulo="Numerador" className="col-md-3 mb-0" dica="Ex.: 2">
              <input type="number" min="1" className="form-control" value={valor.fracao.numerador}
                onChange={(e) => atualizarFracao({ numerador: Number(e.target.value) })} />
            </Campo>
            <Campo rotulo="Denominador" className="col-md-4 mb-0" dica="Ex.: 3 = dois terços">
              <input type="number" min="1" className="form-control" value={valor.fracao.denominador}
                onChange={(e) => atualizarFracao({ denominador: Number(e.target.value) })} />
            </Campo>
          </>
        ) : null}
        {valor.tipo === 'numero_fixo' ? (
          <Campo rotulo="Número de parlamentares" className="col-md-7 mb-0">
            <input type="number" min="0" className="form-control" value={valor.numero}
              onChange={(e) => atualizar({ numero: Number(e.target.value) })} />
          </Campo>
        ) : null}
      </div>
      {valor.tipo === 'maioria_qualificada' ? (
        <div className="small texto-suave mt-2">
          Regra: {valor.fracao.numerador}/{valor.fracao.denominador} dos membros da legislatura (arredondado para cima).
        </div>
      ) : null}
    </div>
  );
}

function UploadImagem({ rotulo: nome, valor, aoMudar, erro, aoErro }) {
  const inputRef = useRef(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async () => {
    const arquivo = inputRef.current?.files?.[0];
    if (!arquivo) { aoErro('Selecione uma imagem (PNG, JPEG ou WebP, até 3 MB).'); return; }
    setEnviando(true);
    aoErro('');
    try {
      const fd = new FormData();
      fd.append('foto', arquivo);
      const { data } = await api.post('/uploads/foto', fd);
      aoMudar(data.url);
      if (inputRef.current) inputRef.current.value = '';
    } catch (e) {
      aoErro(mensagemErro(e, 'Não foi possível enviar a imagem.'));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Campo rotulo={nome} dica="PNG, JPEG ou WebP até 3 MB. Enviada ao servidor e validada pelo conteúdo.">
      <div className="d-flex gap-2 align-items-center flex-wrap">
        <input ref={inputRef} type="file" className="form-control" style={{ maxWidth: 260 }} accept="image/png,image/jpeg,image/webp" />
        <button type="button" className="btn btn-outline-sigep btn-sm" disabled={enviando} onClick={enviar}>
          {enviando ? 'Enviando...' : 'Enviar imagem'}
        </button>
        {valor ? (
          <>
            <img src={valor} alt="" style={{ height: 42, maxWidth: 120, objectFit: 'contain' }} className="border rounded p-1 bg-white"
              onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => aoMudar('')}>Remover</button>
          </>
        ) : <span className="small texto-suave">Nenhuma imagem definida</span>}
      </div>
    </Campo>
  );
}

export default function Configuracoes() {
  const { temPermissao } = useAuth();
  const podeEditar = temPermissao('configuracoes.editar');

  const [aba, setAba] = useState('instituicao');
  const [form, setForm] = useState(null);
  const [meta, setMeta] = useState({});
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [erroImg, setErroImg] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const { data } = await api.get('/configuracoes');
      setForm(montarForm(data.valores, data.painel));
      setMeta(data.meta || {});
      setErro('');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar as configurações.'));
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    if (!sucesso) return undefined;
    const t = setTimeout(() => setSucesso(''), 5000);
    return () => clearTimeout(t);
  }, [sucesso]);

  const alterar = (secao, campo, valor) => {
    setForm((f) => ({ ...f, [secao]: { ...f[secao], [campo]: valor } }));
  };

  const salvar = async (e) => {
    e.preventDefault();
    if (!form) return;
    setErro(''); setSucesso('');
    if (form.instituicao.nome.trim().length < 2) { setErro('Informe o nome da instituição.'); return; }
    if (form.instituicao.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.instituicao.email.trim())) {
      setErro('Informe um e-mail institucional válido.'); return;
    }
    const alertas = String(form.discurso.alertas_seg || '')
      .split(/[,;\s]+/).map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0 && n <= 3600);
    if (Number(form.discurso.tempo_padrao_seg) < 10) { setErro('O tempo padrão de discurso deve ser de pelo menos 10 segundos.'); return; }
    if (Number(form.discurso.aparte_tempo_padrao_seg) < 5) { setErro('O tempo padrão de aparte deve ser de pelo menos 5 segundos.'); return; }
    if (Number(form.seguranca.senha_minima_caracteres) < 8) { setErro('A senha mínima deve ter pelo menos 8 caracteres.'); return; }

    const payload = {
      instituicao: {
        ...form.instituicao,
        nome: form.instituicao.nome.trim(),
        sigla: form.instituicao.sigla.trim(),
        municipio: form.instituicao.municipio.trim(),
        uf: form.instituicao.uf.trim().toUpperCase(),
        brasao_url: form.instituicao.brasao_url || null,
        logo_url: form.instituicao.logo_url || null,
        endereco: form.instituicao.endereco.trim(),
        telefone: form.instituicao.telefone.trim(),
        email: form.instituicao.email.trim(),
        site: form.instituicao.site.trim(),
      },
      sessao: {
        quorum_abertura: limparQuorum(form.sessao.quorum_abertura),
        quorum_deliberacao: limparQuorum(form.sessao.quorum_deliberacao),
      },
      votacao: form.votacao,
      discurso: {
        tempo_padrao_seg: Math.trunc(Number(form.discurso.tempo_padrao_seg)),
        alertas_seg: alertas,
        aparte_tempo_padrao_seg: Math.trunc(Number(form.discurso.aparte_tempo_padrao_seg)),
        solicitar_fala_tablet: Boolean(form.discurso.solicitar_fala_tablet),
        solicitar_aparte_tablet: Boolean(form.discurso.solicitar_aparte_tablet),
      },
      seguranca: { senha_minima_caracteres: Math.trunc(Number(form.seguranca.senha_minima_caracteres)) },
      sistema: { modo_demonstracao: Boolean(form.sistema.modo_demonstracao), versao: form.sistema.versao.trim() || '1.0.0' },
      painel: {
        nome_institucional: form.painel.nome_institucional.trim() || null,
        brasao_url: form.painel.brasao_url || null,
        logo_url: form.painel.logo_url || null,
        cor_primaria: form.painel.cor_primaria,
        cor_secundaria: form.painel.cor_secundaria,
        cor_fundo: form.painel.cor_fundo,
        cor_destaque: form.painel.cor_destaque,
        layout_parlamentares: form.painel.layout_parlamentares,
        tempo_exibicao_resultado_seg: Math.trunc(Number(form.painel.tempo_exibicao_resultado_seg)),
        telas_automaticas: Boolean(form.painel.telas_automaticas),
        resolucao: form.painel.resolucao,
        mostrar_fotos: Boolean(form.painel.mostrar_fotos),
      },
    };

    setSalvando(true);
    try {
      const { data } = await api.put('/configuracoes', payload);
      setSucesso(
        data.alteradas > 0
          ? `Configurações salvas (${data.alteradas} seção(ões) alterada(s): ${(data.chaves || []).join(', ')}).`
          : 'Nenhuma alteração detectada.',
      );
      const atual = await api.get('/configuracoes');
      setForm(montarForm(atual.data.valores, atual.data.painel));
      setMeta(atual.data.meta || {});
    } catch (err) {
      setErro(mensagemErro(err, 'Não foi possível salvar as configurações.'));
    } finally {
      setSalvando(false);
    }
  };

  if (carregando && !form) return <Carregando texto="Carregando configurações..." />;

  if (!form) {
    return (
      <div className="sigep-card"><div className="sigep-card-body"><Feedback erro={erro} aoFecharErro={() => setErro('')} /></div></div>
    );
  }

  const tsMeta = meta.instituicao?.atualizadoEm;

  return (
    <form onSubmit={salvar}>
      <div className="pagina-titulo">
        <div>
          <h1>Configurações</h1>
          <p>Identidade institucional, regras de quórum, padrões de votação e discurso, segurança e aparência do telão.</p>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <button type="button" className="btn btn-outline-sigep btn-sm" disabled={salvando} onClick={carregar}>
            <i className="bi bi-arrow-clockwise me-1" /> Recarregar
          </button>
          {podeEditar ? (
            <button type="submit" className="btn btn-sigep btn-sm" disabled={salvando}>
              <i className={`bi ${salvando ? 'bi-hourglass-split' : 'bi-check2'} me-1`} /> {salvando ? 'Salvando...' : 'Salvar configurações'}
            </button>
          ) : null}
        </div>
      </div>

      {!podeEditar ? (
        <div className="mb-3"><Aviso tipo="info"><i className="bi bi-lock me-1" />Você pode consultar as configurações, mas não possui permissão <code>configuracoes.editar</code> para alterá-las.</Aviso></div>
      ) : null}

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="d-flex gap-2 flex-wrap mb-3">
        {ABAS.map((a) => (
          <button key={a.id} type="button" className={`btn btn-sm ${aba === a.id ? 'btn-sigep' : 'btn-outline-secondary'}`} onClick={() => setAba(a.id)}>
            <i className={`bi ${a.icone} me-1`} /> {a.nome}
          </button>
        ))}
      </div>

      <fieldset disabled={!podeEditar || salvando}>
        {aba === 'instituicao' ? (
          <div className="sigep-card">
            <div className="sigep-card-header d-flex justify-content-between align-items-center">
              <h5 className="mb-0">Identificação da instituição</h5>
              {tsMeta ? <span className="small texto-suave">Atualizado em {formatarDataHora(tsMeta)}</span> : null}
            </div>
            <div className="sigep-card-body">
              <Feedback erro={erroImg} aoFecharErro={() => setErroImg('')} />
              <div className="row g-2">
                <Campo rotulo="Nome da Câmara" className="col-md-8" obrigatorio>
                  <input className="form-control" maxLength={160} value={form.instituicao.nome}
                    onChange={(e) => alterar('instituicao', 'nome', e.target.value)} />
                </Campo>
                <Campo rotulo="Sigla" className="col-md-4">
                  <input className="form-control" maxLength={20} value={form.instituicao.sigla} placeholder="Ex.: CMXX"
                    onChange={(e) => alterar('instituicao', 'sigla', e.target.value)} />
                </Campo>
                <Campo rotulo="Município" className="col-md-6">
                  <input className="form-control" maxLength={120} value={form.instituicao.municipio}
                    onChange={(e) => alterar('instituicao', 'municipio', e.target.value)} />
                </Campo>
                <Campo rotulo="UF" className="col-md-2">
                  <input className="form-control" maxLength={2} value={form.instituicao.uf} placeholder="UF"
                    onChange={(e) => alterar('instituicao', 'uf', e.target.value)} />
                </Campo>
                <Campo rotulo="Telefone" className="col-md-4">
                  <input className="form-control" maxLength={40} value={form.instituicao.telefone}
                    onChange={(e) => alterar('instituicao', 'telefone', e.target.value)} />
                </Campo>
                <Campo rotulo="E-mail institucional" className="col-md-4">
                  <input type="email" className="form-control" maxLength={160} value={form.instituicao.email}
                    onChange={(e) => alterar('instituicao', 'email', e.target.value)} />
                </Campo>
                <Campo rotulo="Site" className="col-md-4">
                  <input className="form-control" maxLength={200} value={form.instituicao.site} placeholder="https://..."
                    onChange={(e) => alterar('instituicao', 'site', e.target.value)} />
                </Campo>
                <Campo rotulo="Endereço" className="col-md-4">
                  <input className="form-control" maxLength={240} value={form.instituicao.endereco}
                    onChange={(e) => alterar('instituicao', 'endereco', e.target.value)} />
                </Campo>
                <div className="col-md-4">
                  <UploadImagem rotulo="Brasão" valor={form.instituicao.brasao_url} erro={erroImg} aoErro={setErroImg}
                    aoMudar={(url) => alterar('instituicao', 'brasao_url', url)} />
                </div>
                <div className="col-md-4">
                  <UploadImagem rotulo="Logotipo" valor={form.instituicao.logo_url} erro={erroImg} aoErro={setErroImg}
                    aoMudar={(url) => alterar('instituicao', 'logo_url', url)} />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {aba === 'quorum' ? (
          <div className="sigep-card">
            <div className="sigep-card-header"><h5 className="mb-0">Quórum das sessões</h5></div>
            <div className="sigep-card-body">
              <p className="small texto-suave">
                O quórum de abertura é verificado no momento em que a sessão é iniciada; o de deliberação é exigido para abrir votações.
                O total de membros considera as cadeiras da legislatura em exercício.
              </p>
              <CampoQuorum titulo="Quórum de abertura" dica="Presenças mínimas para instalar a sessão."
                valor={form.sessao.quorum_abertura} aoMudar={(v) => alterar('sessao', 'quorum_abertura', v)} />
              <CampoQuorum titulo="Quórum de deliberação" dica="Presenças mínimas para abrir votações na sessão."
                valor={form.sessao.quorum_deliberacao} aoMudar={(v) => alterar('sessao', 'quorum_deliberacao', v)} />
            </div>
          </div>
        ) : null}

        {aba === 'votacao' ? (
          <div className="sigep-card">
            <div className="sigep-card-header"><h5 className="mb-0">Padrões de votação</h5></div>
            <div className="sigep-card-body">
              <p className="small texto-suave">Valores sugeridos ao preparar uma votação. Cada votação pode sobrescrever essas regras no momento da criação.</p>
              <div className="row g-2">
                <Campo rotulo="Maioria padrão" className="col-md-6">
                  <SelectIcone valor={form.votacao.tipo_maioria_padrao} aoMudar={(v) => alterar('votacao', 'tipo_maioria_padrao', v)}
                    opcoes={['simples', 'absoluta', 'qualificada', 'quorum_especifico'].map((x) => ({ valor: x, rotulo: rotulo('maioria', x) }))} />
                </Campo>
                <Campo rotulo="Base de cálculo padrão" className="col-md-6">
                  <SelectIcone valor={form.votacao.base_calculo_padrao} aoMudar={(v) => alterar('votacao', 'base_calculo_padrao', v)}
                    opcoes={['presentes', 'membros_legislatura', 'aptos'].map((x) => ({ valor: x, rotulo: rotulo('baseCalculo', x) }))} />
                </Campo>
                <Campo rotulo="Empate padrão" className="col-md-6">
                  <SelectIcone valor={form.votacao.desempate_padrao} aoMudar={(v) => alterar('votacao', 'desempate_padrao', v)}
                    opcoes={['rejeicao', 'aprovacao', 'presidente'].map((x) => ({ valor: x, rotulo: rotulo('desempate', x) }))} />
                </Campo>
                <div className="col-md-6">
                  <div className="form-check form-switch mt-2">
                    <input className="form-check-input" type="checkbox" role="switch" id="cfg-abstencao"
                      checked={form.votacao.permitir_abstencao_padrao}
                      onChange={(e) => alterar('votacao', 'permitir_abstencao_padrao', e.target.checked)} />
                    <label className="form-check-label small" htmlFor="cfg-abstencao">Permitir abstenção por padrão</label>
                  </div>
                  <div className="form-check form-switch mt-2">
                    <input className="form-check-input" type="checkbox" role="switch" id="cfg-presidente"
                      checked={form.votacao.permitir_presidente_padrao}
                      onChange={(e) => alterar('votacao', 'permitir_presidente_padrao', e.target.checked)} />
                    <label className="form-check-label small" htmlFor="cfg-presidente">Permitir que o Presidente vote por padrão</label>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {aba === 'discurso' ? (
          <div className="sigep-card">
            <div className="sigep-card-header"><h5 className="mb-0">Discursos e apartes</h5></div>
            <div className="sigep-card-body">
              <div className="row g-2">
                <Campo rotulo="Tempo padrão de discurso (segundos)" className="col-md-4">
                  <input type="number" min="10" max="7200" className="form-control" value={form.discurso.tempo_padrao_seg}
                    onChange={(e) => alterar('discurso', 'tempo_padrao_seg', e.target.value)} />
                </Campo>
                <Campo rotulo="Alertas sonoros/visuais (segundos)" className="col-md-4" dica="Lista separada por vírgula, ex.: 60, 30">
                  <input className="form-control" value={form.discurso.alertas_seg}
                    onChange={(e) => alterar('discurso', 'alertas_seg', e.target.value)} />
                </Campo>
                <Campo rotulo="Tempo padrão de aparte (segundos)" className="col-md-4">
                  <input type="number" min="5" max="1800" className="form-control" value={form.discurso.aparte_tempo_padrao_seg}
                    onChange={(e) => alterar('discurso', 'aparte_tempo_padrao_seg', e.target.value)} />
                </Campo>
                <div className="col-md-6">
                  <div className="form-check form-switch">
                    <input className="form-check-input" type="checkbox" role="switch" id="cfg-solic-fala"
                      checked={form.discurso.solicitar_fala_tablet}
                      onChange={(e) => alterar('discurso', 'solicitar_fala_tablet', e.target.checked)} />
                    <label className="form-check-label small" htmlFor="cfg-solic-fala">Permitir que o vereador solicite inscrição para falar pelo tablet</label>
                  </div>
                </div>
                <div className="col-md-6">
                  <div className="form-check form-switch">
                    <input className="form-check-input" type="checkbox" role="switch" id="cfg-solic-aparte"
                      checked={form.discurso.solicitar_aparte_tablet}
                      onChange={(e) => alterar('discurso', 'solicitar_aparte_tablet', e.target.checked)} />
                    <label className="form-check-label small" htmlFor="cfg-solic-aparte">Permitir que o vereador solicite aparte pelo tablet</label>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {aba === 'painel' ? (
          <div className="sigep-card">
            <div className="sigep-card-header"><h5 className="mb-0">Aparência do telão e do portal</h5></div>
            <div className="sigep-card-body">
              <div className="row g-2">
                <Campo rotulo="Nome exibido no painel" className="col-md-6" dica="Se vazio, usa o nome da instituição.">
                  <input className="form-control" maxLength={160} value={form.painel.nome_institucional}
                    onChange={(e) => alterar('painel', 'nome_institucional', e.target.value)} />
                </Campo>
                <Campo rotulo="Layout dos parlamentares" className="col-md-3">
                  <SelectIcone valor={form.painel.layout_parlamentares} aoMudar={(v) => alterar('painel', 'layout_parlamentares', v)}
                    opcoes={[{ valor: 'grade', rotulo: 'Grade' }, { valor: 'lista', rotulo: 'Lista' }]} />
                </Campo>
                <Campo rotulo="Resolução" className="col-md-3">
                  <SelectIcone valor={form.painel.resolucao} aoMudar={(v) => alterar('painel', 'resolucao', v)}
                    opcoes={[{ valor: 'auto', rotulo: 'Automática' }, { valor: '1920x1080', rotulo: '1920 × 1080' }, { valor: '1366x768', rotulo: '1366 × 768' }]} />
                </Campo>
                <Campo rotulo="Cor primária" className="col-md-3">
                  <div className="d-flex gap-2 align-items-center">
                    <input type="color" className="form-control form-control-color" value={form.painel.cor_primaria}
                      onChange={(e) => alterar('painel', 'cor_primaria', e.target.value)} title="Cor primária" />
                    <input className="form-control" value={form.painel.cor_primaria} maxLength={9}
                      onChange={(e) => alterar('painel', 'cor_primaria', e.target.value)} />
                  </div>
                </Campo>
                <Campo rotulo="Cor secundária" className="col-md-3">
                  <div className="d-flex gap-2 align-items-center">
                    <input type="color" className="form-control form-control-color" value={form.painel.cor_secundaria}
                      onChange={(e) => alterar('painel', 'cor_secundaria', e.target.value)} title="Cor secundária" />
                    <input className="form-control" value={form.painel.cor_secundaria} maxLength={9}
                      onChange={(e) => alterar('painel', 'cor_secundaria', e.target.value)} />
                  </div>
                </Campo>
                <Campo rotulo="Cor de fundo" className="col-md-3">
                  <div className="d-flex gap-2 align-items-center">
                    <input type="color" className="form-control form-control-color" value={form.painel.cor_fundo}
                      onChange={(e) => alterar('painel', 'cor_fundo', e.target.value)} title="Cor de fundo" />
                    <input className="form-control" value={form.painel.cor_fundo} maxLength={9}
                      onChange={(e) => alterar('painel', 'cor_fundo', e.target.value)} />
                  </div>
                </Campo>
                <Campo rotulo="Cor de destaque" className="col-md-3">
                  <div className="d-flex gap-2 align-items-center">
                    <input type="color" className="form-control form-control-color" value={form.painel.cor_destaque}
                      onChange={(e) => alterar('painel', 'cor_destaque', e.target.value)} title="Cor de destaque" />
                    <input className="form-control" value={form.painel.cor_destaque} maxLength={9}
                      onChange={(e) => alterar('painel', 'cor_destaque', e.target.value)} />
                  </div>
                </Campo>
                <Campo rotulo="Tempo de resultado em tela (segundos)" className="col-md-3">
                  <input type="number" min="0" max="600" className="form-control" value={form.painel.tempo_exibicao_resultado_seg}
                    onChange={(e) => alterar('painel', 'tempo_exibicao_resultado_seg', e.target.value)} />
                </Campo>
                <div className="col-md-4">
                  <div className="form-check form-switch mt-2">
                    <input className="form-check-input" type="checkbox" role="switch" id="cfg-painel-fotos"
                      checked={form.painel.mostrar_fotos}
                      onChange={(e) => alterar('painel', 'mostrar_fotos', e.target.checked)} />
                    <label className="form-check-label small" htmlFor="cfg-painel-fotos">Exibir fotos dos parlamentares no painel</label>
                  </div>
                </div>
                <div className="col-md-4">
                  <div className="form-check form-switch mt-2">
                    <input className="form-check-input" type="checkbox" role="switch" id="cfg-painel-auto"
                      checked={form.painel.telas_automaticas}
                      onChange={(e) => alterar('painel', 'telas_automaticas', e.target.checked)} />
                    <label className="form-check-label small" htmlFor="cfg-painel-auto">Troca automática de tela (votação → resultado → discurso)</label>
                  </div>
                </div>
                <div className="col-md-6">
                  <UploadImagem rotulo="Brasão do painel" valor={form.painel.brasao_url} erro={erroImg} aoErro={setErroImg}
                    aoMudar={(url) => alterar('painel', 'brasao_url', url)} />
                </div>
                <div className="col-md-6">
                  <UploadImagem rotulo="Logotipo do painel" valor={form.painel.logo_url} erro={erroImg} aoErro={setErroImg}
                    aoMudar={(url) => alterar('painel', 'logo_url', url)} />
                </div>
                <div className="col-12">
                  <div className="border rounded-3 p-3" style={{ background: form.painel.cor_fundo, color: '#fff' }}>
                    <div className="small text-uppercase fw-bold" style={{ color: form.painel.cor_destaque, letterSpacing: '.06em' }}>
                      Pré-visualização do telão
                    </div>
                    <div className="d-flex align-items-center gap-2 flex-wrap mt-1">
                      {(form.painel.brasao_url || form.instituicao.brasao_url) ? (
                        <img src={form.painel.brasao_url || form.instituicao.brasao_url} alt="" style={{ height: 46, objectFit: 'contain' }} />
                      ) : null}
                      <div>
                        <div className="fw-bold fs-5">{form.painel.nome_institucional || form.instituicao.nome || 'Câmara Municipal'}</div>
                        <div className="small" style={{ opacity: 0.8 }}>
                          {[form.instituicao.municipio, form.instituicao.uf].filter(Boolean).join(' — ') || 'Município — UF'}
                        </div>
                      </div>
                      <span className="ms-auto badge" style={{ background: form.painel.cor_primaria, border: `1px solid ${form.painel.cor_secundaria}` }}>
                        Sessão ordinária
                      </span>
                    </div>
                    <div className="mt-2 p-2 rounded" style={{ background: form.painel.cor_primaria }}>
                      <span className="small">Placar simbólico: </span>
                      <strong style={{ color: '#6ee7b7' }}>SIM 8</strong> · <strong style={{ color: '#fca5a5' }}>NÃO 1</strong>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {aba === 'seguranca' ? (
          <div className="row g-3">
            <div className="col-lg-6">
              <div className="sigep-card h-100">
                <div className="sigep-card-header"><h5 className="mb-0">Segurança</h5></div>
                <div className="sigep-card-body">
                  <Campo rotulo="Tamanho mínimo da senha (caracteres)" dica="Aplicado na troca e redefinição de senhas. Mínimo recomendado: 8.">
                    <input type="number" min="8" max="64" className="form-control" value={form.seguranca.senha_minima_caracteres}
                      onChange={(e) => alterar('seguranca', 'senha_minima_caracteres', e.target.value)} />
                  </Campo>
                  <div className="alert alert-info py-2 small mb-0">
                    <div><i className="bi bi-shield-check me-1" />Senhas protegidas com Argon2id.</div>
                    <div><i className="bi bi-clock-history me-1" />Sessões com token de acesso curto e refresh rotativo revogável.</div>
                    <div><i className="bi bi-fingerprint me-1" />Todas as ações sensíveis são registradas na trilha de auditoria encadeada por hash.</div>
                  </div>
                </div>
              </div>
            </div>
            <div className="col-lg-6">
              <div className="sigep-card h-100">
                <div className="sigep-card-header"><h5 className="mb-0">Sistema</h5></div>
                <div className="sigep-card-body">
                  <Campo rotulo="Versão do sistema">
                    <input className="form-control" maxLength={30} value={form.sistema.versao}
                      onChange={(e) => alterar('sistema', 'versao', e.target.value)} />
                  </Campo>
                  <div className="form-check form-switch">
                    <input className="form-check-input" type="checkbox" role="switch" id="cfg-demo"
                      checked={form.sistema.modo_demonstracao}
                      onChange={(e) => alterar('sistema', 'modo_demonstracao', e.target.checked)} />
                    <label className="form-check-label small" htmlFor="cfg-demo">
                      Modo demonstração
                      <span className="d-block texto-suave">Exibe indicativo de ambiente de demonstração no portal e no painel. Não altera os dados.</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </fieldset>

      {podeEditar ? (
        <div className="d-flex justify-content-end gap-2 mt-3">
          <button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={carregar}>Descartar alterações</button>
          <button type="submit" className="btn btn-sigep" disabled={salvando}>
            <i className={`bi ${salvando ? 'bi-hourglass-split' : 'bi-check2'} me-1`} /> {salvando ? 'Salvando...' : 'Salvar configurações'}
          </button>
        </div>
      ) : null}
    </form>
  );
}

function limparQuorum(q) {
  if (q.tipo === 'maioria_qualificada') {
    return { tipo: 'maioria_qualificada', fracao: { numerador: Math.max(1, Math.trunc(Number(q.fracao.numerador) || 2)), denominador: Math.max(1, Math.trunc(Number(q.fracao.denominador) || 3)) } };
  }
  if (q.tipo === 'numero_fixo') return { tipo: 'numero_fixo', numero: Math.max(0, Math.trunc(Number(q.numero) || 0)) };
  return { tipo: 'maioria_absoluta' };
}

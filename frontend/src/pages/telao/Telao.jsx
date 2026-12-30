import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useSessaoSocket } from '../../contexts/SocketContext.jsx';
import {
  formatarData, formatarDataHora, formatarHoraCurta, formatarMs, iniciais, rotulo,
} from '../../utils/format.js';
import { somFimTempo } from '../../utils/som.js';
import { useAlertaTempo, useSom } from '../../hooks/useSom.js';
import { Carregando, StatusBadge } from '../../components/Comuns.jsx';

const NOME_TELA = {
  sessao: 'Sessão',
  pauta: 'Pauta',
  quorum: 'Quórum e presença',
  votacao: 'Votação em andamento',
  resultado: 'Resultado da votação',
  discurso: 'Pronunciamento',
};

const STATUS_PARLAMENTAR = {
  presente: 'Presente',
  ausente: 'Ausente',
  ausente_temporario: 'Em saída temporária',
  justificado: 'Justificado',
  licenciado: 'Licenciado',
  pendente: 'Pendente',
};

function formatarRelogio(d) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(d);
}

function formatarDataLonga(d) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Fortaleza', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  }).format(d);
}

function votosPorVereador(votos) {
  const mapa = new Map();
  for (const v of votos || []) mapa.set(v.vereadorId, v.voto);
  return mapa;
}

function TelaoAoVivo() {
  const [sessaoId, setSessaoId] = useState(null);
  const [verificando, setVerificando] = useState(true);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let ativo = true;
    const buscar = async () => {
      try {
        const { data } = await api.get('/publico/portal');
        if (!ativo) return;
        setSessaoId(data?.sessaoAoVivoId || null);
        setErro('');
      } catch (e) {
        if (ativo) setErro(mensagemErro(e, 'Não foi possível localizar a sessão ao vivo.'));
      } finally {
        if (ativo) setVerificando(false);
      }
    };
    buscar();
    const t = setInterval(buscar, 15000);
    return () => { ativo = false; clearInterval(t); };
  }, []);

  if (verificando) return <Carregando texto="Localizando sessão ao vivo..." />;

  if (!sessaoId) {
    return (
      <div className="telao-raiz" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div className="telao-aviso">
          <i className="bi bi-display" />
          <h2>Nenhuma sessão ao vivo no momento</h2>
          <p style={{ color: 'rgba(238,243,251,.75)' }}>
            {erro || 'Quando uma sessão for iniciada, o telão abrirá automaticamente.'}
          </p>
        </div>
      </div>
    );
  }

  return <TelaoSessao key={sessaoId} sessaoId={sessaoId} />;
}

export default function Telao() {
  const { sessaoId } = useParams();
  if (!sessaoId) return <TelaoAoVivo />;
  return <TelaoSessao key={sessaoId} sessaoId={sessaoId} />;
}

function TelaoSessao({ sessaoId }) {
  const [painel, setPainel] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [agora, setAgora] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const [atualizadoEm, setAtualizadoEm] = useState(0);
  const debounceRef = useRef(null);
  const buscaRef = useRef(false);
  const som = useSom();

  const agoraServidor = agora + offset;
  const discursoAtual = painel?.discurso || null;
  const votacaoAtual = painel?.votacao || null;
  const servidorEmMs = Date.parse(painel?.servidorEm || '') || 0;
  const restanteFala = discursoAtual?.emAndamento && !discursoAtual.emAparte && servidorEmMs
    ? Math.max(0, Number(discursoAtual.restanteMs || 0) - (agoraServidor - servidorEmMs))
    : null;
  const restanteAparte = discursoAtual?.aparteAtivo && servidorEmMs
    ? Math.max(0, Number(discursoAtual.aparteAtivo.restanteMs || 0) - (agoraServidor - servidorEmMs))
    : null;
  const restanteVotacao = votacaoAtual?.status === 'aberta' && votacaoAtual.encerraEm
    ? Math.max(0, Date.parse(votacaoAtual.encerraEm) - agoraServidor)
    : null;

  useAlertaTempo({
    id: discursoAtual?.emAndamento && !discursoAtual.emAparte ? `discurso-${discursoAtual.id}` : null,
    restanteMs: restanteFala,
    limiaresSeg: discursoAtual?.alertasSeg || [60, 30],
    ativo: Boolean(discursoAtual?.emAndamento && !discursoAtual.emAparte),
  });
  useAlertaTempo({
    id: discursoAtual?.aparteAtivo ? `aparte-${discursoAtual.aparteAtivo.id}` : null,
    restanteMs: restanteAparte,
    limiaresSeg: [],
    ativo: Boolean(discursoAtual?.aparteAtivo),
  });
  useAlertaTempo({
    id: votacaoAtual?.status === 'aberta' ? `votacao-${votacaoAtual.id}` : null,
    restanteMs: restanteVotacao,
    limiaresSeg: [30, 10],
    ativo: votacaoAtual?.status === 'aberta',
  });

  const carregar = useCallback(async (silencioso = true) => {
    if (buscaRef.current || !sessaoId) return;
    buscaRef.current = true;
    try {
      const { data } = await api.get(`/sessoes/${sessaoId}/painel`);
      setPainel(data);
      const servidor = Date.parse(data.servidorEm || '') || Date.now();
      setOffset(servidor - Date.now());
      setAgora(Date.now());
      setAtualizadoEm(Date.now());
      setErro('');
    } catch (e) {
      if (!silencioso || !painel) setErro(mensagemErro(e, 'Não foi possível carregar o painel da sessão.'));
    } finally {
      buscaRef.current = false;
      setCarregando(false);
    }
  }, [sessaoId, painel]);

  useEffect(() => {
    setCarregando(true);
    setPainel(null);
    carregar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessaoId]);

  const agendar = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => carregar(true), 250);
  }, [carregar]);

  useSessaoSocket({
    sessaoId,
    publico: true,
    ativo: Boolean(sessaoId),
    aoEvento: (nome, payload) => {
      if (nome === 'discurso:encerrado' && payload?.motivo === 'tempo_esgotado') somFimTempo();
      if (nome === 'votacao:encerrada' && payload?.motivo === 'tempo_esgotado') somFimTempo();
      if (nome !== 'servidor:ola') agendar();
    },
    aoConectar: () => agendar(),
  });

  // Sinal de "ao vivo": atualização bem-sucedida nos últimos 15 segundos
  // (o socket dispara recargas imediatas e há uma sincronização periódica de segurança).
  const conectado = Boolean(atualizadoEm) && (agora - atualizadoEm) < 15000;

  // Sincronização periódica de segurança (janela de resultado, relógio, reconexões)
  useEffect(() => {
    const t = setInterval(() => carregar(true), 8000);
    return () => clearInterval(t);
  }, [carregar]);

  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    document.title = painel?.sessao ? `${painel.sessao.tipoSigla || 'Sessão'} ${painel.sessao.numero}/${painel.sessao.ano} — W2E` : 'Telão — W2E';
    return () => { document.title = 'W2E — Gestão Eletrônica do Plenário'; };
  }, [painel?.sessao]);

  if (carregando && !painel) return <Carregando texto="Carregando painel do plenário..." />;

  if (!painel) {
    return (
      <div className="telao-raiz" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div className="telao-aviso">
          <i className="bi bi-display" />
          <h2>Painel indisponível</h2>
          <p style={{ color: 'rgba(238,243,251,.75)' }}>{erro || 'Sessão não encontrada.'}</p>
          <p className="small" style={{ color: 'rgba(238,243,251,.55)' }}>Verifique o endereço do telão ou aguarde a sessão ser cadastrada.</p>
        </div>
      </div>
    );
  }

  const cfg = painel.configuracao || {};
  const s = painel.sessao;
  const tela = painel.tela || 'sessao';
  const estilo = {
    '--telao-primaria': cfg.cor_primaria || '#1a4f8a',
    '--telao-fundo': cfg.cor_fundo || '#07172e',
    '--telao-destaque': cfg.cor_destaque || '#e8b93a',
    background: cfg.cor_fundo || '#07172e',
  };
  const dataRef = new Date(agoraServidor);

  const alternarTelaCheia = () => {
    try {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    } catch { /* ignore */ }
  };

  return (
    <div className="telao-raiz" style={estilo}>
      <header className="telao-cabecalho">
        <div className="telao-instituicao">
          {cfg.brasao_url || cfg.logo_url ? (
            <img src={cfg.brasao_url || cfg.logo_url} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          ) : null}
          <div>
            <h1>{cfg.nome_institucional || 'Câmara Municipal'}</h1>
            <small>
              {[cfg.sigla, cfg.municipio && cfg.uf ? `${cfg.municipio} - ${cfg.uf}` : cfg.municipio || cfg.uf].filter(Boolean).join(' · ')}
              {cfg.sigla || cfg.municipio ? ' · ' : ''}Plenário
            </small>
          </div>
        </div>
        <div className="telao-relogio">
          <strong>{formatarRelogio(dataRef)}</strong>
          <span style={{ textTransform: 'capitalize' }}>{formatarDataLonga(dataRef)}</span>
        </div>
      </header>

      <div className="telao-faixa-sessao">
        <div>
          <small>{s.tipoNome} · {s.numero}/{s.ano} · {formatarData(s.data)}{s.horarioPrevisto ? ` · ${formatarHoraCurta(s.horarioPrevisto)}` : ''}{s.local ? ` · ${s.local}` : ''}</small>
          <h2>{s.titulo}</h2>
        </div>
        <div className="d-flex align-items-center gap-2 flex-wrap">
          {painel.etapas?.find((e) => e.chave === s.etapaAtualChave)?.nome ? (
            <span className="etiqueta etiqueta-escura">{painel.etapas.find((e) => e.chave === s.etapaAtualChave).nome}</span>
          ) : null}
          <StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} />
          {painel.telaForcada && painel.telaForcada !== 'auto' ? (
            <span className="etiqueta etiqueta-alerta" title="Tela fixada pelo operador do plenário">Tela fixa: {rotulo('telaTelao', painel.telaForcada)}</span>
          ) : null}
        </div>
      </div>

      <main className="telao-corpo">
        {tela === 'votacao' && <TelaVotacao painel={painel} agoraServidor={agoraServidor} />}
        {tela === 'resultado' && <TelaResultado painel={painel} />}
        {tela === 'discurso' && <TelaDiscurso painel={painel} agoraServidor={agoraServidor} />}
        {tela === 'pauta' && <TelaPauta painel={painel} />}
        {tela === 'quorum' && <TelaQuorum painel={painel} />}
        {tela === 'sessao' && <TelaSessao painel={painel} />}
      </main>

      <footer className="telao-rodape">
        <span className={`telao-pontos ${conectado ? 'online' : ''}`}>
          {conectado ? 'Atualização em tempo real' : 'Reconectando...'}
          {' · '}Tela: {NOME_TELA[tela] || tela}
        </span>
        <span className="d-flex align-items-center gap-2">
          <span className="d-none d-md-inline">Atualizado em {formatarDataHora(painel.geradoEm || painel.servidorEm)}</span>
          <button
            type="button"
            className={`btn btn-sm btn-link p-0 ms-2 ${som.mudo || !som.desbloqueado ? 'text-warning' : 'text-white-50'}`}
            onClick={som.alternar}
            title={som.mudo || !som.desbloqueado ? 'Ativar som do cronômetro' : 'Silenciar alertas sonoros'}
            aria-label={som.mudo || !som.desbloqueado ? 'Ativar som do cronômetro' : 'Silenciar alertas sonoros'}
          >
            <i className={`bi ${som.mudo || !som.desbloqueado ? 'bi-volume-mute-fill' : 'bi-volume-up-fill'}`} />
            {som.mudo || !som.desbloqueado ? <span className="small ms-1">Ativar som</span> : null}
          </button>
          <button type="button" className="btn btn-sm btn-link text-white-50 p-0 ms-2" onClick={alternarTelaCheia} title="Tela cheia">
            <i className="bi bi-arrows-fullscreen" />
          </button>
        </span>
      </footer>
      {erro ? <div className="telao-aviso" style={{ position: 'fixed', bottom: 8, left: 8, padding: 6 }}><span className="small text-warning">{erro}</span></div> : null}
    </div>
  );
}

/* ----------------------------- TELAS ----------------------------- */

function MateriasDaVotacao({ materias }) {
  if (!materias?.length) return null;
  return (
    <div className="telao-votacao-materias">
      {materias.map((m) => (
        <div key={m.materiaId || `${m.numero}-${m.ano}`}>
          <strong>{m.tipoSigla} {m.numero}/{m.ano}</strong> — {m.ementa}
        </div>
      ))}
    </div>
  );
}

function TelaVotacao({ painel, agoraServidor }) {
  const v = painel.votacao;
  if (!v) {
    return <div className="telao-aviso"><i className="bi bi-check2-square" /><h2>Nenhuma votação em curso</h2></div>;
  }
  const aberta = v.status === 'aberta';
  const encerrada = v.status === 'encerrada';
  const resultado = v.resultado?.resultado || null;
  const secreta = Boolean(v.secreta);
  const simbolica = v.modalidade === 'simbolica';
  let restante = null;
  if (aberta && v.encerraEm) restante = Math.max(0, Date.parse(v.encerraEm) - agoraServidor);
  const votos = v.votos || [];
  const votosPor = votosPorVereador(votos);
  const contagem = v.contagem || {};
  const totais = v.totais || {};

  return (
    <div className="telao-votacao">
      <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap">
        <div>
          <div className="telao-titulo-tela">
            {aberta ? 'Votação em andamento' : encerrada ? 'Votação encerrada' : 'Votação'}
          </div>
          <h2 className="telao-votacao-titulo mt-2">{v.titulo}</h2>
          <div className="telao-votacao-materias mt-1">
            <MateriasDaVotacao materias={v.materias} />
            <span>
              {simbolica ? 'Votação simbólica' : rotulo('modalidade', v.modalidade)}
              {!simbolica ? ` · ${secreta ? 'Secreta' : 'Pública'}` : ''}
              {` · ${v.turno}º turno`}
              {v.emBloco ? ' · Em bloco' : ''}
            </span>
          </div>
        </div>
        {aberta && restante !== null ? (
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 'clamp(.72rem, 1vw, .9rem)', textTransform: 'uppercase', letterSpacing: '.1em', color: 'rgba(238,243,251,.65)', fontWeight: 700 }}>Tempo restante</div>
            <div style={{
              fontSize: 'clamp(2.4rem, 5.2vw, 4.8rem)', fontWeight: 900, fontVariantNumeric: 'tabular-nums', lineHeight: 1.05,
              color: restante <= 15000 ? '#ff8a7d' : restante <= 30000 ? '#ffd166' : '#fff',
            }}>
              {formatarMs(restante)}
            </div>
          </div>
        ) : null}
      </div>

      {simbolica ? (
        <div className="telao-aviso">
          <i className="bi bi-hand-index-thumb" />
          <h2>{encerrada && resultado ? rotulo('resultado', resultado) : 'Votação simbólica'}</h2>
          <p style={{ color: 'rgba(238,243,251,.75)' }}>{encerrada ? 'Resultado declarado pela presidência.' : 'O resultado será declarado pela presidência ao final da votação.'}</p>
        </div>
      ) : (
        <>
          <div className={`telao-contagem ${encerrada ? 'encerrada' : ''}`}>
            {secreta ? (
              <>
                <div className="caixa total"><span>Votos registrados</span><strong>{Number(contagem.totalVotos || 0)}</strong></div>
                <div className="caixa total"><span>Total de aptos</span><strong>{Number(totais.totalAptos || 0)}</strong></div>
              </>
            ) : (
              <>
                <div className="caixa sim"><span>SIM</span><strong>{Number(contagem.sim || 0)}</strong></div>
                <div className="caixa nao"><span>NÃO</span><strong>{Number(contagem.nao || 0)}</strong></div>
                <div className="caixa abstencao"><span>ABSTENÇÕES</span><strong>{Number(contagem.abstencao || 0)}</strong></div>
                <div className="caixa total"><span>Total de votos</span><strong>{Number(contagem.totalVotos || 0)}</strong></div>
              </>
            )}
          </div>

          {secreta ? (
            <div className="telao-votacao-materias" style={{ textAlign: 'center' }}>
              <i className="bi bi-shield-lock me-1" /> Votação secreta: nenhuma escolha é associada ao parlamentar.
            </div>
          ) : (
            <>
              {encerrada && resultado ? (
                <div style={{ textAlign: 'center' }}>
                  <span className={`etiqueta ${resultado === 'aprovada' ? 'etiqueta-sucesso' : resultado === 'rejeitada' ? 'etiqueta-perigo' : 'etiqueta-alerta'}`} style={{ fontSize: 'clamp(.9rem, 1.6vw, 1.25rem)', padding: '8px 18px' }}>
                    Resultado: {rotulo('resultado', resultado)}
                  </span>
                </div>
              ) : null}
              <ParlamentaresVotacao painel={painel} votosPor={votosPor} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function ParlamentaresVotacao({ painel, votosPor }) {
  const parlamentares = painel.parlamentares || [];
  if (!parlamentares.length) return null;
  const votaram = parlamentares.filter((p) => votosPor.has(p.vereadorId));
  const faltam = parlamentares.length - votaram.length;
  const ordenar = (lista) => [...lista].sort((a, b) => String(a.nomeParlamentar || '').localeCompare(String(b.nomeParlamentar || ''), 'pt-BR'));

  return (
    <>
      <div className="telao-parlamentares">
        {ordenar(votaram).map((p) => {
          const voto = votosPor.get(p.vereadorId);
          const cor = voto === 'sim' ? '#2fbf71' : voto === 'nao' ? '#ff6b5e' : '#e8a23a';
          const temFoto = Boolean(p.fotoUrl && painel.configuracao?.mostrar_fotos !== false);
          return (
            <div key={p.vereadorId} className="telao-parlamentar" style={{ borderLeftColor: cor }}>
              {painel.configuracao?.mostrar_fotos !== false ? (
                <span className="avatar" style={{ width: 38, height: 38, flexBasis: 38, background: temFoto ? 'transparent' : undefined, overflow: 'hidden' }}>
                  {!temFoto ? iniciais(p.nomeParlamentar) : null}
                  {temFoto ? <img src={p.fotoUrl} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement.textContent = iniciais(p.nomeParlamentar); }} /> : null}
                </span>
              ) : null}
              <div style={{ minWidth: 0 }}>
                <strong className="text-truncate">{p.nomeParlamentar}</strong>
                <small>{p.partidoSigla || 'Sem partido'}</small>
              </div>
              <span className="ms-auto fw-bold" style={{ color: cor, fontSize: 'clamp(.7rem, 1vw, .9rem)', whiteSpace: 'nowrap' }}>
                {rotulo('voto', voto)}
              </span>
            </div>
          );
        })}
      </div>
      <div className="telao-votacao-materias text-center" style={{ marginTop: 'auto' }}>
        {votaram.length} voto(s) registrado(s) · {faltam > 0 ? `${faltam} parlamentar(es) ainda podem votar` : 'Todos os votos registrados'}
      </div>
    </>
  );
}

function TelaResultado({ painel }) {
  const v = painel.votacao;
  if (!v?.resultado) {
    return <div className="telao-aviso"><i className="bi bi-bar-chart" /><h2>Nenhum resultado recente</h2></div>;
  }
  const r = v.resultado;
  const resultado = r.resultado || 'inconclusivo';
  const contagem = v.contagem || {};
  return (
    <div className="telao-resultado">
      <div className="telao-titulo-tela">Resultado da votação</div>
      <div className={`veredito ${resultado}`}>{rotulo('resultado', resultado)}</div>
      <div style={{ fontSize: 'clamp(1rem, 1.8vw, 1.5rem)', fontWeight: 700 }}>{v.titulo}</div>
      {(v.materias || []).map((m) => (
        <div key={m.materiaId || `${m.numero}-${m.ano}`} style={{ color: 'rgba(238,243,251,.75)', fontSize: 'clamp(.8rem, 1.1vw, 1.05rem)', maxWidth: 1100 }}>
          <strong>{m.tipoSigla} {m.numero}/{m.ano}</strong> — {m.ementa}
        </div>
      ))}
      <div className="telao-contagem encerrada" style={{ width: '100%', maxWidth: 1100, marginTop: 8 }}>
        {v.secreta ? (
          <>
            <div className="caixa total"><span>Votos registrados</span><strong>{Number(contagem.totalVotos || 0)}</strong></div>
            <div className="caixa total"><span>Aptos</span><strong>{Number(r.totalAptos || 0)}</strong></div>
            <div className="caixa total"><span>Membros</span><strong>{Number(r.totalMembros || 0)}</strong></div>
          </>
        ) : (
          <>
            <div className="caixa sim"><span>SIM</span><strong>{Number(r.sim || 0)}</strong></div>
            <div className="caixa nao"><span>NÃO</span><strong>{Number(r.nao || 0)}</strong></div>
            <div className="caixa abstencao"><span>ABSTENÇÕES</span><strong>{Number(r.abstencao || 0)}</strong></div>
            <div className="caixa total"><span>Total</span><strong>{Number(r.totalVotos || 0)}</strong></div>
          </>
        )}
      </div>
      <div className="criterio">
        {r.criterio || `${rotulo('maioria', r.tipoMaioria)} · ${rotulo('baseCalculo', r.baseCalculo)}`}
        {r.minimoVotos != null ? ` · Mínimo de votos: ${r.minimoVotos}` : ''}
        {r.quorumExigido ? ` · Quórum exigido: ${r.quorumExigido}` : ''}
        {v.secreta ? ' · Votação secreta (totais agregados)' : ''}
        {v.turno ? ` · ${v.turno}º turno` : ''}
      </div>
      {r.desempateVoto ? (
        <div className="criterio"><strong>Desempate pelo Presidente:</strong> voto {String(r.desempateVoto).toUpperCase()}</div>
      ) : null}
      {r.hash ? <div className="hash mono">Hash de integridade: {String(r.hash).slice(0, 40)}…</div> : null}
      {painel.telaMotivo?.resultadoExibicaoAte ? (
        <div className="criterio" style={{ fontSize: '.78rem', opacity: 0.75 }}>
          Este resultado permanece em exibição até {formatarDataHora(painel.telaMotivo.resultadoExibicaoAte)}.
        </div>
      ) : null}
    </div>
  );
}

function TelaDiscurso({ painel, agoraServidor }) {
  const d = painel.discurso;
  if (!d) {
    return <div className="telao-aviso"><i className="bi bi-mic-mute" /><h2>Nenhum pronunciamento em curso</h2></div>;
  }
  const restante = d.emAndamento
    ? Math.max(0, Number(d.restanteMs || 0) - (agoraServidor - Date.parse(painel.servidorEm || '')))
    : Math.max(0, Number(d.restanteMs || 0));
  const alerta = restante <= 60000 && restante > 0;
  const esgotado = restante <= 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 'clamp(12px,1.6vw,22px)' }}>
      <div className="telao-titulo-tela">Pronunciamento em curso</div>
      <div className="telao-discurso">
        <div className="foto">
          {d.fotoUrl && painel.configuracao?.mostrar_fotos !== false ? (
            <img src={d.fotoUrl} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          ) : null}
          {!(d.fotoUrl && painel.configuracao?.mostrar_fotos !== false) ? iniciais(d.nomeParlamentar) : null}
        </div>
        <div>
          <h2>{d.nomeParlamentar}</h2>
          <div className="tipo">
            {d.tipoNome}{d.partidoSigla ? ` · ${d.partidoSigla}` : ''}
            {d.emAparte ? ' · Em aparte' : ''}
          </div>
          <div className={`cronometro ${esgotado ? 'esgotado' : alerta ? 'alerta' : ''}`}>{formatarMs(restante)}</div>
          <div style={{ color: 'rgba(238,243,251,.65)', fontSize: 'clamp(.8rem,1.1vw,1rem)', marginTop: 4 }}>
            {d.emAndamento ? 'Tempo restante' : 'Fala pausada'} · Tempo total {formatarMs(Number(d.tempoTotalSeg || 0) * 1000)}
          </div>
        </div>
      </div>

      {d.aparteAtivo ? (
        <div className="aparte" style={{ borderRadius: 14, padding: 'clamp(10px,1.3vw,18px)', background: 'rgba(232,185,58,.16)', border: '1px solid rgba(232,185,58,.4)' }}>
          <div className="d-flex justify-content-between align-items-center gap-3 flex-wrap">
            <span style={{ fontSize: 'clamp(.95rem,1.6vw,1.4rem)', fontWeight: 700 }}>
              <i className="bi bi-chat-dots me-2" />Aparte: {d.aparteAtivo.nomeParlamentar}
              {d.aparteAtivo.partidoSigla ? ` (${d.aparteAtivo.partidoSigla})` : ''}
            </span>
            <span className="mono" style={{ fontSize: 'clamp(1.3rem,2.6vw,2.2rem)', fontWeight: 800 }}>
              {formatarMs(Math.max(0, Number(d.aparteAtivo.restanteMs || 0) - (agoraServidor - Date.parse(painel.servidorEm || ''))))}
            </span>
          </div>
        </div>
      ) : null}

      {d.proximos?.length ? (
        <div>
          <div className="telao-titulo-tela" style={{ fontSize: 'clamp(.85rem,1.1vw,1rem)' }}>Próximos oradores</div>
          <div className="telao-parlamentares mt-2">
            {d.proximos.slice(0, 6).map((p) => (
              <div key={p.id} className="telao-parlamentar" style={{ borderLeftColor: '#64748b' }}>
                <div style={{ minWidth: 0 }}>
                  <strong className="text-truncate">{p.ordem}º · {p.nomeParlamentar}</strong>
                  <small>{p.tipoNome}{p.partidoSigla ? ` · ${p.partidoSigla}` : ''} · {formatarMs(Number(p.tempoSeg || 0) * 1000)}</small>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TelaPauta({ painel }) {
  const pauta = painel.pauta;
  const itens = pauta?.itens || [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 'clamp(10px,1.4vw,18px)', overflow: 'auto' }}>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
        <div className="telao-titulo-tela">Ordem do dia</div>
        {pauta?.publicadaEm ? <span style={{ color: 'rgba(238,243,251,.6)', fontSize: 'clamp(.72rem,.95vw,.9rem)' }}>Publicada em {formatarDataHora(pauta.publicadaEm)}</span> : null}
      </div>
      {!pauta ? (
        <div className="telao-aviso"><i className="bi bi-list-ol" /><h2>Pauta ainda não publicada</h2></div>
      ) : (
        <table className="telao-pauta">
          <thead>
            <tr><th style={{ width: 52 }}>Ordem</th><th style={{ width: 150 }}>Matéria</th><th>Ementa</th><th style={{ width: 220 }}>Autores</th><th style={{ width: 130 }}>Situação</th></tr>
          </thead>
          <tbody>
            {itens.map((i) => {
              const resultado = i.resultadoVotacao || null;
              const cls = resultado === 'aprovada' ? 'etiqueta-sucesso'
                : resultado === 'rejeitada' ? 'etiqueta-perigo'
                : resultado === 'empatada' ? 'etiqueta-alerta'
                : i.status === 'votada' || i.status === 'discutida' ? 'etiqueta-sucesso'
                : i.status === 'em_votacao' || i.status === 'em_discussao' ? 'etiqueta-alerta'
                : 'etiqueta-escura';
              const texto = resultado ? rotulo('resultado', resultado) : rotulo('pautaItemStatus', i.status);
              return (
                <tr key={i.id || i.ordem}>
                  <td className="mono">{i.ordem}º</td>
                  <td><strong>{i.tipoSigla} {i.numero}/{i.ano}</strong>{i.etapa && i.etapa !== 'ordem_do_dia' ? <div style={{ fontSize: '.75em', color: 'rgba(238,243,251,.55)' }}>{String(i.etapa).replace(/_/g, ' ')}</div> : null}</td>
                  <td>{i.ementa}</td>
                  <td style={{ fontSize: '.9em', color: 'rgba(238,243,251,.75)' }}>{i.autores || '—'}</td>
                  <td><span className={`etiqueta ${cls}`}>{texto}</span></td>
                </tr>
              );
            })}
            {itens.length === 0 ? <tr><td colSpan={5} style={{ textAlign: 'center', padding: 28, color: 'rgba(238,243,251,.65)' }}>Nenhum item na pauta.</td></tr> : null}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TelaQuorum({ painel }) {
  const q = painel.quorum || {};
  const parlamentares = painel.parlamentares || [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 'clamp(10px,1.4vw,18px)', overflow: 'auto' }}>
      <div className="telao-titulo-tela">Quórum e presença</div>
      <div className="telao-kpis">
        <div className="telao-kpi"><span>Membros</span><strong>{q.totalMembros ?? 0}</strong></div>
        <div className="telao-kpi"><span>Presentes</span><strong style={{ color: '#5fe3a1' }}>{q.presentes ?? 0}</strong></div>
        <div className="telao-kpi"><span>Ausentes</span><strong>{q.ausentes ?? 0}</strong></div>
        <div className="telao-kpi"><span>Justificados</span><strong>{q.justificados ?? 0}</strong></div>
        <div className="telao-kpi"><span>Licenciados</span><strong>{q.licenciados ?? 0}</strong></div>
        <div className="telao-kpi"><span>Saídas temporárias</span><strong>{q.saidasTemporarias ?? 0}</strong></div>
      </div>
      <div className="d-flex gap-3 flex-wrap" style={{ fontSize: 'clamp(.82rem,1.1vw,1.05rem)' }}>
        <span className="etiqueta etiqueta-escura">
          Quórum de abertura: {q.quorumAbertura?.atingido ? 'ATINGIDO' : 'NÃO ATINGIDO'} ({q.quorumAbertura?.minimo ?? '—'} de {q.totalMembros ?? '—'})
        </span>
        <span className="etiqueta etiqueta-escura">
          Quórum de deliberação: {q.quorumDeliberacao?.atingido ? 'ATINGIDO' : 'NÃO ATINGIDO'} ({q.quorumDeliberacao?.minimo ?? '—'})
        </span>
      </div>
      <div className="telao-parlamentares">
        {[...parlamentares].sort((a, b) => String(a.nomeParlamentar || '').localeCompare(String(b.nomeParlamentar || ''), 'pt-BR')).map((p) => {
          const temFoto = Boolean(p.fotoUrl && painel.configuracao?.mostrar_fotos !== false);
          return (
            <div key={p.vereadorId} className={`telao-parlamentar ${p.status}`}>
              <span className="avatar" style={{ width: 42, height: 42, flexBasis: 42, background: temFoto ? 'transparent' : undefined, overflow: 'hidden' }}>
                {!temFoto ? iniciais(p.nomeParlamentar) : null}
                {temFoto ? <img src={p.fotoUrl} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement.textContent = iniciais(p.nomeParlamentar); }} /> : null}
              </span>
              <div style={{ minWidth: 0 }}>
                <strong className="text-truncate">{p.nomeParlamentar}</strong>
                <small>{p.partidoSigla || 'Sem partido'} · {STATUS_PARLAMENTAR[p.status] || p.status}</small>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TelaSessao({ painel }) {
  const s = painel.sessao;
  const etapas = painel.etapas || [];
  const pauta = painel.pauta;
  const ocorrencias = painel.ocorrencias || [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 'clamp(12px,1.6vw,22px)', overflow: 'auto' }}>
      <div className="telao-titulo-tela">
        {{ em_andamento: 'Sessão em andamento', suspensa: 'Sessão suspensa', encerrada: 'Sessão encerrada', cancelada: 'Sessão cancelada' }[s.situacao] || 'Sessão'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr)', gap: 'clamp(12px,1.8vw,26px)' }}>
        <div>
          <h2 style={{ fontSize: 'clamp(1.6rem, 3.4vw, 3.1rem)', fontWeight: 900, lineHeight: 1.1, margin: 0 }}>{s.titulo}</h2>
          <div style={{ color: 'rgba(238,243,251,.75)', fontSize: 'clamp(.9rem, 1.3vw, 1.25rem)', marginTop: 8 }}>
            {s.tipoNome} nº {s.numero}/{s.ano} · {formatarData(s.data)}{s.horarioPrevisto ? ` · ${formatarHoraCurta(s.horarioPrevisto)}` : ''}
            {s.local ? ` · ${s.local}` : ''}
          </div>
          {s.presidenteNome ? (
            <div style={{ marginTop: 12, fontSize: 'clamp(.9rem, 1.25vw, 1.15rem)' }}>
              <span style={{ color: 'rgba(238,243,251,.6)' }}>Presidência: </span><strong>{s.presidenteNome}</strong>
            </div>
          ) : null}
          {s.situacao === 'suspensa' ? (
            <div className="alert alert-warning mt-3 mb-0" style={{ fontSize: 'clamp(.85rem,1.2vw,1.05rem)' }}>
              <i className="bi bi-pause-circle me-2" />Sessão suspensa{s.suspensaoMotivo ? `: ${s.suspensaoMotivo}` : ''}.
            </div>
          ) : null}
          {s.situacao === 'encerrada' && s.encerramentoObservacao ? (
            <div className="alert alert-info mt-3 mb-0" style={{ fontSize: 'clamp(.95rem,1.35vw,1.2rem)', fontWeight: 700 }}>
              <i className="bi bi-info-circle me-2" />{s.encerramentoObservacao}
            </div>
          ) : null}
          {ocorrencias.length ? (
            <div style={{ marginTop: 16 }}>
              <div className="telao-titulo-tela" style={{ fontSize: 'clamp(.8rem,1.05vw,.98rem)' }}>Comunicados</div>
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: 'rgba(238,243,251,.82)', fontSize: 'clamp(.82rem,1.1vw,1.02rem)' }}>
                {ocorrencias.slice(0, 3).map((o) => <li key={o.id}>{o.descricao}</li>)}
              </ul>
            </div>
          ) : null}
        </div>
        <div>
          <div className="telao-titulo-tela" style={{ fontSize: 'clamp(.8rem,1.05vw,.98rem)' }}>Etapas da sessão</div>
          <div className="etapas-lista mt-2">
            {etapas.map((e) => (
              <span key={e.id || e.chave} className={`etapa-pill ${e.chave === s.etapaAtualChave ? 'atual' : e.status === 'concluida' ? 'concluida' : ''}`} style={{ color: e.chave === s.etapaAtualChave ? '#fff' : undefined }}>
                {e.nome}
              </span>
            ))}
          </div>
          <div className="telao-kpis" style={{ marginTop: 16 }}>
            <div className="telao-kpi"><span>Presentes</span><strong>{painel.quorum?.presentes ?? 0}</strong></div>
            <div className="telao-kpi"><span>Membros</span><strong>{painel.quorum?.totalMembros ?? 0}</strong></div>
          </div>
          {pauta?.itens?.length ? (
            <div style={{ marginTop: 16 }}>
              <div className="telao-titulo-tela" style={{ fontSize: 'clamp(.8rem,1.05vw,.98rem)' }}>Pauta da sessão</div>
              <ol style={{ margin: '8px 0 0', paddingLeft: 20, fontSize: 'clamp(.78rem,1.02vw,.96rem)', color: 'rgba(238,243,251,.86)' }}>
                {pauta.itens.map((i) => {
                  const resultado = i.resultadoVotacao || null;
                  const cor = resultado === 'aprovada' ? '#9be7b0' : resultado === 'rejeitada' ? '#ffb3b3' : resultado === 'empatada' ? '#ffd27a' : 'rgba(238,243,251,.7)';
                  const rotuloResultado = resultado === 'aprovada' ? 'Aprovada' : resultado === 'rejeitada' ? 'Rejeitada' : resultado === 'empatada' ? 'Empatada' : rotulo('pautaItemStatus', i.status);
                  return (
                    <li key={i.id || i.ordem} style={{ marginBottom: 6 }}>
                      <strong>{i.tipoSigla} {i.numero}/{i.ano}</strong>
                      <span style={{ marginLeft: 8, color: cor, fontWeight: 700 }}>({rotuloResultado})</span>
                      <div style={{ color: 'rgba(238,243,251,.68)' }}>{i.ementa}</div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

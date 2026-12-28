import { useMemo, useState } from 'react';
import { SECOES, normalizar, textoDaSecao } from '../../data/manual.js';

export default function Manual() {
  const [busca, setBusca] = useState('');
  const [secaoAtiva, setSecaoAtiva] = useState(SECOES[0].id);
  const termo = normalizar(busca).trim();
  const secoes = useMemo(() => {
    if (!termo) return SECOES;
    return SECOES.filter((s) => textoDaSecao(s).includes(termo));
  }, [termo]);

  const irPara = (e, id) => {
    e.preventDefault();
    setSecaoAtiva(id);
    const el = document.getElementById(`manual-${id}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="manual-pagina">
      <section className="manual-hero">
        <div className="manual-hero-selo"><i className="bi bi-book-half me-2" />Manual do usuário · SIGEP 1.0</div>
        <h1>Manual do usuário</h1>
        <p>
          Guia completo de todas as funções do SIGEP — Sistema Integrado de Gestão Eletrônica do Plenário:
          acesso, sessões, presença e quórum, votações, discursos, matérias e pauta, acesso parlamentar, telão, portal,
          relatórios, auditoria, configurações, usuários e notificações.
        </p>
        <div className="manual-hero-acoes no-print">
          <div className="manual-busca">
            <i className="bi bi-search" aria-hidden="true" />
            <input
              type="search"
              className="form-control"
              placeholder="Buscar no manual (ex.: votação secreta, acesso parlamentar, relatório...)"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              aria-label="Buscar no manual"
            />
            {busca ? (
              <button type="button" className="manual-busca-limpar" onClick={() => setBusca('')} aria-label="Limpar busca">
                <i className="bi bi-x-lg" />
              </button>
            ) : null}
          </div>
          <a
            className="btn btn-dourado manual-botao-pdf"
            href="/manual/manual-do-usuario-sigep.pdf"
            download="Manual-do-Usuario-SIGEP.pdf"
            title="Baixar o manual completo em PDF"
          >
            <i className="bi bi-file-earmark-pdf me-1" /> Baixar PDF do manual
          </a>
          <button type="button" className="btn manual-btn-imprimir" onClick={() => window.print()}>
            <i className="bi bi-printer me-1" /> Imprimir
          </button>
        </div>
        <div className="manual-hero-metricas">
          <span><i className="bi bi-journal-text me-1" />{SECOES.length} seções</span>
          <span><i className="bi bi-images me-1" />Ilustrações de cada módulo</span>
          <span><i className="bi bi-check2-circle me-1" />Passo a passo e dicas</span>
        </div>
      </section>

      {termo ? (
        <div className="manual-resultado-busca no-print">
          <i className="bi bi-funnel me-1" />
          {secoes.length === 0
            ? `Nenhuma seção encontrada para “${busca}”. Tente outra palavra-chave.`
            : `${secoes.length} de ${SECOES.length} seções encontradas para “${busca}”.`}
        </div>
      ) : null}

      <div className="manual-layout">
        <aside className="manual-indice no-print" aria-label="Índice do manual">
          <div className="manual-indice-titulo">Neste manual</div>
          <nav>
            {secoes.map((s) => (
              <a
                key={s.id}
                href={`#manual-${s.id}`}
                className={secaoAtiva === s.id ? 'ativo' : ''}
                onClick={(e) => irPara(e, s.id)}
              >
                <span className="manual-indice-num">{s.numero}</span>
                <span>{s.titulo}</span>
              </a>
            ))}
          </nav>
          {secoes.length === 0 ? <div className="small texto-suave p-2">Sem resultados.</div> : null}
        </aside>

        <div className="manual-conteudo">
          {secoes.map((s) => (
            <section key={s.id} id={`manual-${s.id}`} className="sigep-card manual-secao">
              <header className="manual-secao-cabecalho">
                <div className="manual-secao-icone"><i className={`bi ${s.icone}`} /></div>
                <div className="manual-secao-titulos">
                  <div className="manual-secao-numero">Seção {s.numero}</div>
                  <h2>{s.titulo}</h2>
                  {s.caminho ? (
                    <div className="manual-secao-caminho"><i className="bi bi-link-45deg me-1" />{s.caminho}</div>
                  ) : null}
                </div>
              </header>

              <p className="manual-resumo">{s.resumo}</p>

              {s.imagem ? (
                <figure className="manual-figura">
                  <a href={s.imagem} target="_blank" rel="noreferrer" title="Abrir ilustração em tamanho real">
                    <img src={s.imagem} alt={s.legenda || s.titulo} loading="lazy" />
                  </a>
                  <figcaption>
                    <span>{s.legenda}</span>
                    <span className="manual-figura-zoom no-print"><i className="bi bi-arrows-fullscreen me-1" />Clique para ampliar</span>
                  </figcaption>
                </figure>
              ) : null}

              {s.passos?.length ? (
                <div className="manual-bloco">
                  <h3><i className="bi bi-list-ol me-2" />Como usar — passo a passo</h3>
                  <ol className="manual-passos">
                    {s.passos.map((p, i) => <li key={i}>{p}</li>)}
                  </ol>
                </div>
              ) : null}

              {s.checklist?.length ? (
                <div className="manual-rotina">
                  {s.checklist.map((fase) => (
                    <div key={fase.fase} className="manual-rotina-fase">
                      <h3><i className="bi bi-check2-square me-2" />{fase.fase}</h3>
                      <ul>
                        {fase.itens.map((item, i) => (
                          <li key={i}><i className="bi bi-check-lg me-2" />{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : null}

              {s.recursos?.length ? (
                <div className="manual-bloco">
                  <h3><i className="bi bi-grid-3x3-gap me-2" />Funcionalidades e detalhes</h3>
                  <div className="manual-grade">
                    {s.recursos.map((r) => (
                      <div key={r.titulo} className="manual-recurso">
                        <strong>{r.titulo}</strong>
                        <p>{r.texto}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {s.faq?.length ? (
                <div className="manual-bloco">
                  <div className="manual-faq">
                    {s.faq.map((f, i) => (
                      <div key={i} className="manual-faq-item">
                        <strong><i className="bi bi-question-circle me-2" />{f.pergunta}</strong>
                        <p>{f.resposta}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {s.dica ? (
                <div className="manual-dica">
                  <i className="bi bi-lightbulb-fill" aria-hidden="true" />
                  <div><strong>Dica:</strong> {s.dica}</div>
                </div>
              ) : null}
            </section>
          ))}

          {secoes.length === 0 ? (
            <div className="sigep-card manual-secao text-center p-5">
              <i className="bi bi-search" style={{ fontSize: '2rem', color: 'var(--sigep-suave)' }} />
              <h2 className="h5 mt-3">Nenhuma seção encontrada</h2>
              <p className="texto-suave mb-3">Não encontramos conteúdo para “{busca}”.</p>
              <button type="button" className="btn btn-sigep" onClick={() => setBusca('')}>Limpar busca</button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

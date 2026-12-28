import { useEffect, useState } from 'react';
import { api, mensagemErro } from '../api/client.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { Campo, Feedback, ModalBase } from './Ui.jsx';

export default function ModalAlterarSenha({ aberto, aoFechar }) {
  const { atualizarUsuario } = useAuth();
  const [senha, setSenha] = useState({ atual: '', nova: '', confirmar: '' });
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (aberto) {
      setSenha({ atual: '', nova: '', confirmar: '' });
      setErro('');
      setOk('');
      setSalvando(false);
    }
  }, [aberto]);

  const alterarSenha = async (e) => {
    e.preventDefault();
    setErro('');
    setOk('');
    if (!senha.atual || !senha.nova) { setErro('Preencha a senha atual e a nova senha.'); return; }
    if (senha.nova !== senha.confirmar) { setErro('A confirmação não coincide com a nova senha.'); return; }
    setSalvando(true);
    try {
      await api.post('/auth/alterar-senha', { senhaAtual: senha.atual, novaSenha: senha.nova });
      setOk('Senha alterada com sucesso. As demais sessões abertas foram encerradas.');
      setSenha({ atual: '', nova: '', confirmar: '' });
      await atualizarUsuario();
    } catch (err) {
      setErro(mensagemErro(err, 'Não foi possível alterar a senha.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <ModalBase
      aberto={aberto}
      titulo="Alterar minha senha"
      aoFechar={aoFechar}
      tamanho="md"
      rodape={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={aoFechar}>Fechar</button>
          <button type="submit" form="form-senha" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Salvando...' : 'Alterar senha'}</button>
        </>
      )}
    >
      <form id="form-senha" onSubmit={alterarSenha}>
        <Feedback erro={erro} sucesso={ok} aoFecharErro={() => setErro('')} />
        <Campo rotulo="Senha atual" obrigatorio>
          <input type="password" className="form-control" autoComplete="current-password" value={senha.atual} onChange={(e) => setSenha((s) => ({ ...s, atual: e.target.value }))} />
        </Campo>
        <Campo rotulo="Nova senha" obrigatorio dica="Mínimo de 8 caracteres, com letras maiúsculas, minúsculas, número e símbolo; evite dados pessoais.">
          <input type="password" className="form-control" autoComplete="new-password" value={senha.nova} onChange={(e) => setSenha((s) => ({ ...s, nova: e.target.value }))} />
        </Campo>
        <Campo rotulo="Confirmar nova senha" obrigatorio>
          <input type="password" className="form-control" autoComplete="new-password" value={senha.confirmar} onChange={(e) => setSenha((s) => ({ ...s, confirmar: e.target.value }))} />
        </Campo>
      </form>
    </ModalBase>
  );
}

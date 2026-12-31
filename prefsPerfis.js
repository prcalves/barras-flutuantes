// Página "Perfis" da janela de ajustes.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ANTERIOR, EXTENSAO_ARQUIVO} from './perfis.js';

export function paginaPerfis(janela, perfis) {
    const p = new Adw.PreferencesPage({title: 'Perfis', icon_name: 'user-bookmarks-symbolic'});
    const avisar = title => janela.add_toast(new Adw.Toast({title: GLib.markup_escape_text(title, -1)}));
    // Um erro vira aviso na janela, em vez de sumir no registro do sistema.
    const tentar = async acao => {
        try {
            await acao();
        } catch (e) {
            if (e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                return;
            console.error(e);
            avisar(e.message);
        }
        atualizar();
    };

    const novo = new Adw.PreferencesGroup({
        title: 'Salvar o visual atual',
        description: 'Guarda as barras, as linhas, os ícones e o papel de parede do jeito que estão agora.',
    });
    const nome = new Adw.EntryRow({title: 'Nome do perfil', max_length: 40});
    const salvar = new Gtk.Button({label: 'Salvar', valign: Gtk.Align.CENTER, sensitive: false,
        css_classes: ['suggested-action']});
    const gravar = () => nome.text.trim() && tentar(() => {
        perfis.salvar(nome.text);
        nome.text = '';
        avisar('Visual salvo');
    });
    nome.connect('changed', () => (salvar.sensitive = nome.text.trim() !== ''));
    nome.connect('entry-activated', gravar);
    salvar.connect('clicked', gravar);
    nome.add_suffix(salvar);
    novo.add(nome);
    p.add(novo);

    const meus = new Adw.PreferencesGroup({title: 'Meus perfis'});
    const importar = new Gtk.Button({label: 'Importar…', valign: Gtk.Align.CENTER, css_classes: ['flat']});
    meus.header_suffix = importar;
    p.add(meus);
    const prontos = new Adw.PreferencesGroup({
        title: 'Prontos', description: 'Mudam as barras, as linhas e os ícones. O papel de parede fica como está.',
    });
    p.add(prontos);

    const filtros = () => {
        const filtro = new Gtk.FileFilter({name: 'Visual das barras'});
        filtro.add_pattern(`*${EXTENSAO_ARQUIVO}`);
        const lista = new Gio.ListStore({item_type: Gtk.FileFilter});
        lista.append(filtro);
        return lista;
    };
    const escolher = (metodo, opcoes) => new Promise((ok, erro) => {
        const dialogo = new Gtk.FileDialog({filters: filtros(), ...opcoes});
        dialogo[metodo](janela, null, (d, res) => {
            try {
                ok(d[`${metodo}_finish`](res));
            } catch (e) {
                erro(e);
            }
        });
    });

    importar.connect('clicked', () => tentar(async () => {
        const arquivo = await escolher('open', {title: 'Importar visual'});
        importar.sensitive = false;
        try {
            avisar(`“${await perfis.importar(arquivo)}” entrou na lista. Clique em Usar para aplicar.`);
        } finally {
            importar.sensitive = true;
        }
    }));

    const acoes = {
        exportar: perfil => tentar(async () => {
            const destino = await escolher('save', {
                title: 'Exportar visual', initial_name: `${perfil.nome.replaceAll('/', '-')}${EXTENSAO_ARQUIVO}`,
            });
            avisar('Exportando…');
            await perfis.exportar(perfil.id, destino);
            avisar('Visual exportado, com as imagens incluídas');
        }),
        substituir: perfil => confirmar('Substituir este perfil?',
            `“${perfil.nome}” passa a guardar o visual que está na tela agora.`, 'Substituir',
            () => perfis.substituir(perfil.id)),
        excluir: perfil => confirmar('Excluir este perfil?',
            `“${perfil.nome}” vai para a lixeira. O visual na tela não muda.`, 'Excluir',
            () => perfis.excluir(perfil.id)),
    };

    function confirmar(heading, body, rotulo, acao) {
        const d = new Adw.AlertDialog({heading, body, close_response: 'nao', default_response: 'nao'});
        d.add_response('nao', 'Cancelar');
        d.add_response('sim', rotulo);
        d.set_response_appearance('sim', Adw.ResponseAppearance.DESTRUCTIVE);
        d.connect('response', (_d, r) => r === 'sim' && tentar(acao));
        d.present(janela);
    }

    function linhaDe(perfil, emUso) {
        const linha = new Adw.ActionRow({
            title: GLib.markup_escape_text(perfil.nome, -1),
            subtitle: perfil.id === ANTERIOR ? 'Cópia automática, para desfazer a troca'
                : perfil.pronto ? GLib.markup_escape_text(perfil.descricao ?? '', -1) : '',
        });
        if (emUso) {
            linha.add_suffix(new Gtk.Label({label: 'Em uso', css_classes: ['dim-label']}));
        } else {
            const usar = new Gtk.Button({label: 'Usar', valign: Gtk.Align.CENTER});
            usar.connect('clicked', () => tentar(() => perfis.aplicar(perfil.id)));
            linha.add_suffix(usar);
        }
        if (!perfil.pronto) {
            const grupo = new Gio.SimpleActionGroup();
            const menu = new Gio.Menu();
            for (const [id, rotulo] of [['exportar', 'Exportar…'],
                ['substituir', 'Substituir pelo visual atual…'], ['excluir', 'Excluir…']]) {
                const acao = new Gio.SimpleAction({name: id});
                acao.connect('activate', () => acoes[id](perfil));
                grupo.add_action(acao);
                menu.append(rotulo, `perfil.${id}`);
            }
            const botao = new Gtk.MenuButton({icon_name: 'view-more-symbolic', menu_model: menu,
                valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'Mais opções'});
            botao.insert_action_group('perfil', grupo);
            linha.add_suffix(botao);
        }
        return linha;
    }

    let linhas = [];
    function atualizar() {
        const lista = perfis.listar();
        const emUso = perfis.emUso(lista)?.id;
        linhas.forEach(([g, l]) => g.remove(l));
        linhas = lista.map(perfil => {
            const g = perfil.pronto ? prontos : meus;
            const l = linhaDe(perfil, perfil.id === emUso);
            g.add(l);
            return [g, l];
        });
        meus.description = emUso ? '' : 'O visual na tela ainda não está salvo em um perfil.';
        prontos.visible = lista.some(q => q.pronto);
    }

    perfis.criarPrimeiro();
    atualizar();
    // Acompanha trocas feitas pelo menu do sistema e ajustes nas outras páginas.
    const monitor = perfis.pasta.monitor_directory(Gio.FileMonitorFlags.NONE, null);
    monitor.connect('changed', () => atualizar());
    janela.connect('notify::visible-page', () => janela.visible_page === p && atualizar());
    janela.connect('notify::is-active', () => janela.is_active && atualizar());
    janela.connect('close-request', () => {
        monitor.cancel();
        return false;
    });
    return p;
}

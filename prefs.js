import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {Perfis} from './perfis.js';
import {paginaPerfis} from './prefsPerfis.js';
import {juntarPrevia} from './prefsPrevia.js';
import {pastasDeTemas} from './temas.js';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function controle(ajustes, chave, titulo, subtitulo, unidade) {
    const [, limites] = ajustes.settings_schema.get_key(chave).get_range().deepUnpack();
    const [min, max] = limites.deepUnpack();
    const linha = new Adw.ActionRow({title: titulo, subtitle: subtitulo ?? ''});
    const escala = new Gtk.Scale({
        adjustment: new Gtk.Adjustment({lower: min, upper: max, step_increment: 1, page_increment: 5}),
        digits: 0, draw_value: true, value_pos: Gtk.PositionType.LEFT,
        width_request: 260, valign: Gtk.Align.CENTER,
    });
    escala.set_format_value_func((_e, v) => `${Math.round(v)}${unidade}`);
    ajustes.bind(chave, escala.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
    linha.add_suffix(escala);
    return linha;
}

function chaveLiga(ajustes, chave, titulo, subtitulo) {
    const linha = new Adw.SwitchRow({title: titulo, subtitle: subtitulo ?? ''});
    ajustes.bind(chave, linha, 'active', Gio.SettingsBindFlags.DEFAULT);
    return linha;
}

function cor(ajustes, chave, titulo) {
    const linha = new Adw.ActionRow({title: titulo});
    const botao = new Gtk.ColorDialogButton({
        dialog: new Gtk.ColorDialog({with_alpha: false, title: titulo}), valign: Gtk.Align.CENTER,
    });
    const ler = () => {
        const c = new Gdk.RGBA();
        if (c.parse(ajustes.get_string(chave)) && !c.equal(botao.rgba))
            botao.rgba = c;
    };
    ler();
    ajustes.connect(`changed::${chave}`, ler);
    botao.connect('notify::rgba', () => {
        const {red, green, blue} = botao.rgba;
        const hex = `#${[red, green, blue].map(v =>
            Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
        if (hex !== ajustes.get_string(chave))
            ajustes.set_string(chave, hex);
    });
    linha.add_suffix(botao);
    linha.activatable_widget = botao;
    return linha;
}

function escolha(ajustes, chave, titulo, opcoes) {
    const linha = new Adw.ComboRow({
        title: titulo, model: Gtk.StringList.new(opcoes.map(o => o[1])),
    });
    const ler = () => {
        linha.selected = Math.max(0, opcoes.findIndex(o => o[0] === ajustes.get_string(chave)));
    };
    ler();
    ajustes.connect(`changed::${chave}`, ler);
    linha.connect('notify::selected', () => {
        const [valor] = opcoes[linha.selected];
        if (valor !== ajustes.get_string(chave))
            ajustes.set_string(chave, valor);
    });
    return linha;
}

function grupo(titulo, linhas) {
    const g = new Adw.PreferencesGroup({title: titulo});
    linhas.forEach(l => g.add(l));
    return g;
}

// Volta ajustes ao padrão e oferece desfazer. alvos: lista de [ajustes, chaves].
function voltarAoPadrao(janela, alvos, aviso) {
    const antes = alvos.map(([ajustes, chaves]) =>
        [ajustes, chaves.map(c => [c, ajustes.get_user_value(c)]).filter(([, valor]) => valor)]);
    alvos.forEach(([ajustes, chaves]) => chaves.forEach(c => ajustes.reset(c)));
    const toast = new Adw.Toast({title: aviso, button_label: 'Desfazer', timeout: 10,
        priority: Adw.ToastPriority.HIGH});
    toast.connect('button-clicked', () => antes.forEach(([ajustes, valores]) =>
        valores.forEach(([c, valor]) => ajustes.set_value(c, valor))));
    janela.add_toast(toast);
}

function redefinir(ajustes, titulo, aviso, outros = []) {
    const linha = new Adw.ButtonRow({title: titulo, start_icon_name: 'edit-undo-symbolic'});
    linha.connect('activated', () => voltarAoPadrao(linha.get_root(),
        [[ajustes, ajustes.settings_schema.list_keys()], ...outros], aviso));
    return grupo('', [linha]);
}

// Tudo de uma vez. Os perfis e o papel de parede não mudam.
function restaurarTudo(janela, todos, perfis) {
    const linha = new Adw.ButtonRow({title: 'Restaurar o padrão de tudo…',
        start_icon_name: 'edit-undo-symbolic', css_classes: ['destructive-action']});
    linha.connect('activated', () => {
        const d = new Adw.AlertDialog({
            heading: 'Restaurar o padrão de tudo?',
            body: 'As barras, as linhas, os ícones e as animações voltam ao visual original. ' +
                'Seus perfis e o papel de parede ficam como estão. Se o visual de agora não ' +
                'estiver salvo, ele é guardado em Perfis como “Antes da última troca”.',
            close_response: 'nao', default_response: 'nao',
        });
        d.add_response('nao', 'Cancelar');
        d.add_response('sim', 'Restaurar');
        d.set_response_appearance('sim', Adw.ResponseAppearance.DESTRUCTIVE);
        d.connect('response', (_d, r) => {
            if (r !== 'sim')
                return;
            try {
                perfis.guardarAtual();
            } catch (e) {
                console.error(e);
                janela.add_toast(new Adw.Toast({title: 'Não consegui guardar o visual atual. Nada mudou.'}));
                return;
            }
            // Fica de fora o controle interno das extensões pausadas.
            voltarAoPadrao(janela, todos.map(a => [a, a.settings_schema.list_keys()
                .filter(c => c !== 'extensoes-pausadas')]), 'Padrão restaurado');
        });
        d.present(janela);
    });
    return grupo('', [linha]);
}

function sobre(metadados, pasta) {
    const linha = new Adw.ActionRow({title: metadados.name, subtitle: `Versão ${metadados['version-name']}`});
    linha.add_prefix(new Gtk.Image({pixel_size: 48, margin_top: 8, margin_bottom: 8,
        file: `${pasta}/icones/barras-flutuantes.svg`}));
    return grupo('', [linha]);
}

// Enquanto as cores automáticas valem, as escolhidas ficam guardadas e sem efeito.
function coresManuais(geral, parte, titulo, linhas) {
    const g = grupo(titulo, linhas);
    const ver = () => {
        const automaticas = geral.get_boolean('cores-automaticas') &&
            geral.get_boolean(`cores-automaticas-${parte}`);
        linhas.forEach(l => (l.sensitive = !automaticas));
        g.description = automaticas
            ? 'As cores automáticas estão ligadas em Geral. Estas voltam quando você as desligar.' : null;
    };
    ver();
    geral.connect('changed', ver);
    return g;
}

function paginaBarra(geral, ajustes, titulo, icone, borda) {
    const p = new Adw.PreferencesPage({title: titulo, icon_name: icone});

    const largura = controle(ajustes, 'largura', 'Largura', 'Parte da tela ocupada pela barra', '%');
    ajustes.bind('largura-automatica', largura, 'sensitive', Gio.SettingsBindFlags.INVERT_BOOLEAN);
    const reservar = chaveLiga(ajustes, 'reservar-espaco', 'Reservar espaço', 'Janelas maximizadas não cobrem a barra');
    const verReserva = () => {
        const fixa = ajustes.get_string('esconder') === 'nunca';
        reservar.sensitive = fixa;
        reservar.subtitle = fixa ? 'Janelas maximizadas não cobrem a barra'
            : 'Sem efeito enquanto a barra se esconde sozinha';
    };
    verReserva();
    ajustes.connect('changed::esconder', verReserva);
    p.add(grupo('Tamanho', [
        chaveLiga(ajustes, 'largura-automatica', 'Largura automática', 'Acompanha o conteúdo da barra'),
        largura,
        controle(ajustes, 'altura', 'Altura', null, ' px'),
        controle(ajustes, 'raio', 'Cantos arredondados', 'O máximo útil é metade da altura', ' px'),
    ]));
    p.add(grupo('Posição', [
        controle(ajustes, 'margem', `Distância da borda ${borda}`, 'Zero encosta a barra na borda', ' px'),
        controle(ajustes, 'posicao', 'Posição horizontal', '0 é a esquerda, 50 o centro e 100 a direita', '%'),
        reservar,
    ]));
    p.add(grupo('Transparência', [
        controle(ajustes, 'opacidade', 'Opacidade do fundo', '0 é transparente e 100 é sólido', '%'),
        controle(ajustes, 'desfoque', 'Translucidez', 'Desfoque do papel de parede atrás da barra; 0 desliga', ''),
    ]));
    p.add(coresManuais(geral, 'barras', 'Cores no tema claro', [
        cor(ajustes, 'fundo-claro', 'Fundo'), cor(ajustes, 'texto-claro', 'Texto e ícones'),
    ]));
    p.add(coresManuais(geral, 'barras', 'Cores no tema escuro', [
        cor(ajustes, 'fundo-escuro', 'Fundo'), cor(ajustes, 'texto-escuro', 'Texto e ícones'),
    ]));

    p.add(redefinir(ajustes, 'Voltar esta barra ao padrão', `${titulo}: padrão restaurado`));
    return p;
}

function paginaLinhas(geral, ajustes) {
    const p = new Adw.PreferencesPage({title: 'Linhas', icon_name: 'edit-select-all-symbolic'});
    const ligar = (chave, linha) => {
        ajustes.bind(chave, linha, 'sensitive', Gio.SettingsBindFlags.GET);
        return linha;
    };
    p.add(grupo('Contorno da dock', [
        chaveLiga(ajustes, 'contorno', 'Mostrar contorno', 'Linha em volta da dock'),
        ligar('contorno', controle(ajustes, 'contorno-espessura', 'Espessura', null, ' px')),
    ]));
    p.add(grupo('Separadores', [
        chaveLiga(ajustes, 'separador-lancador', 'Depois do lançador'),
        chaveLiga(ajustes, 'separador-abertos', 'Entre fixados e abertos', 'Aparece quando há um aplicativo aberto que não está fixado'),
        chaveLiga(ajustes, 'separador-estado', 'Antes do relógio e do sistema', 'Aparece quando esses itens estão na dock'),
        controle(ajustes, 'separador-espessura', 'Espessura', null, ' px'),
        controle(ajustes, 'separador-altura', 'Altura', 'Em relação à altura da dock', '%'),
    ]));
    p.add(grupo('Gradiente e transparência', [
        chaveLiga(ajustes, 'gradiente', 'Gradiente', 'Vai da cor 1 à cor 2; desligado, usa só a cor 1'),
        ligar('gradiente', controle(ajustes, 'angulo', 'Direção no contorno', '0 é da esquerda para a direita e 90 é de cima para baixo', '°')),
        controle(ajustes, 'opacidade', 'Opacidade', '0 é transparente e 100 é sólido', '%'),
        controle(ajustes, 'translucidez', 'Translucidez', 'Esfuma a linha, como vidro fosco', '%'),
    ]));
    p.add(coresManuais(geral, 'linhas', 'Cores no tema claro', [cor(ajustes, 'cor1-claro', 'Cor 1'), cor(ajustes, 'cor2-claro', 'Cor 2')]));
    p.add(coresManuais(geral, 'linhas', 'Cores no tema escuro', [cor(ajustes, 'cor1-escuro', 'Cor 1'), cor(ajustes, 'cor2-escuro', 'Cor 2')]));
    p.add(grupo('Sombra', [
        chaveLiga(ajustes, 'sombra', 'Sombra nas linhas', 'Com uma cor viva, vira um brilho'),
        ligar('sombra', controle(ajustes, 'sombra-tamanho', 'Tamanho', null, ' px')),
        ligar('sombra', controle(ajustes, 'sombra-opacidade', 'Opacidade', null, '%')),
        ligar('sombra', cor(ajustes, 'sombra-cor', 'Cor')),
    ]));
    p.add(redefinir(ajustes, 'Voltar as linhas ao padrão', 'Linhas: padrão restaurado'));
    return p;
}

// Temas instalados que trazem ícones de aplicativos, próprios ou herdados.
function temasInstalados() {
    const temas = new Map();
    for (const pasta of pastasDeTemas()) {
        let lista;
        try {
            lista = Gio.File.new_for_path(pasta).enumerate_children('standard::name', 0, null);
        } catch {
            continue;
        }
        for (const info of lista) {
            const id = info.get_name();
            const kf = new GLib.KeyFile();
            try {
                kf.load_from_file(`${pasta}/${id}/index.theme`, GLib.KeyFileFlags.NONE);
                if (!temas.has(id) && kf.get_string('Icon Theme', 'Directories') && !/^(hicolor|default)$/.test(id))
                    temas.set(id, kf.get_string('Icon Theme', 'Name'));
            } catch {
                // Pasta sem tema de ícones, como as que só têm cursores.
            }
        }
    }
    return [...temas].sort((a, b) => a[1].localeCompare(b[1]));
}

const LANCADORES = [
    ['grade', 'Grade'], ['quadrados', 'Quadrados'], ['mosaico', 'Mosaico'], ['linhas', 'Linhas'],
    ['hexagono', 'Hexágono'], ['orbita', 'Órbita'], ['estrela', 'Estrela'], ['foguete', 'Foguete'],
    ['ubuntu', 'Ubuntu'], ['tema', 'Do tema de ícones'],
];

function seletorLancador(ajustes, pasta) {
    const caixa = new Gtk.FlowBox({
        selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 10, min_children_per_line: 5,
        homogeneous: true, column_spacing: 6, row_spacing: 6,
    });
    const botoes = new Map();
    let primeiro = null;
    for (const [id, nome] of LANCADORES) {
        const imagem = new Gtk.Image({pixel_size: 28});
        if (id === 'ubuntu')
            imagem.gicon = new Gio.FileIcon({file: Gio.File.new_for_path('/usr/share/icons/Yaru/scalable/places/start-here-symbolic.svg')});
        else if (id === 'tema')
            imagem.icon_name = 'start-here';
        else
            imagem.gicon = new Gio.FileIcon({file: Gio.File.new_for_path(`${pasta}/icones/${id}-symbolic.svg`)});
        const botao = new Gtk.ToggleButton({child: imagem, tooltip_text: nome, height_request: 48, group: primeiro});
        primeiro ??= botao;
        botao.connect('toggled', () => {
            if (botao.active && ajustes.get_string('lancador') !== id)
                ajustes.set_string('lancador', id);
        });
        botoes.set(id, botao);
        caixa.append(botao);
    }
    const ler = () => {
        const atual = ajustes.get_string('lancador');
        for (const [id, botao] of botoes)
            botao.active = id === atual;
    };
    ler();
    ajustes.connect('changed::lancador', ler);
    return caixa;
}

function escolherImagem(ajustes) {
    const linha = new Adw.ActionRow({title: 'Imagem própria', subtitle_lines: 1});
    const ler = () => {
        const emUso = ajustes.get_string('lancador') === 'arquivo';
        linha.subtitle = emUso
            ? GLib.markup_escape_text(ajustes.get_string('lancador-arquivo'), -1)
            : 'Um arquivo SVG ou PNG seu';
    };
    ler();
    ajustes.connect('changed', ler);
    const botao = new Gtk.Button({label: 'Escolher…', valign: Gtk.Align.CENTER});
    botao.connect('clicked', () => {
        const filtro = new Gtk.FileFilter({name: 'Imagens'});
        ['image/svg+xml', 'image/png'].forEach(m => filtro.add_mime_type(m));
        new Gtk.FileDialog({title: 'Ícone do lançador', default_filter: filtro})
            .open(botao.get_root(), null, (dialogo, res) => {
                try {
                    const caminho = dialogo.open_finish(res).get_path();
                    if (caminho) {
                        ajustes.set_string('lancador-arquivo', caminho);
                        ajustes.set_string('lancador', 'arquivo');
                    }
                } catch (e) {
                    if (!e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                        console.error(e);
                }
            });
    });
    linha.add_suffix(botao);
    return linha;
}

function paginaIcones(ajustes, pasta) {
    const p = new Adw.PreferencesPage({title: 'Ícones', icon_name: 'preferences-desktop-appearance-symbolic'});
    const lancador = new Adw.PreferencesGroup({title: 'Ícone do lançador de aplicativos'});
    lancador.add(seletorLancador(ajustes, pasta));
    p.add(lancador);
    const corPropria = cor(ajustes, 'lancador-cor', 'Cor');
    ajustes.bind('lancador-cor-propria', corPropria, 'sensitive', Gio.SettingsBindFlags.GET);
    p.add(grupo('', [
        escolherImagem(ajustes),
        controle(ajustes, 'lancador-tamanho', 'Tamanho', 'Em relação à altura da dock', '%'),
        chaveLiga(ajustes, 'lancador-cor-propria', 'Usar uma cor própria', 'Desligado, segue a cor de texto da dock. Não muda imagens coloridas'),
        corPropria,
    ]));
    const corEstilo = cor(ajustes, 'estilo-cor', 'Cor única');
    const ver = () => (corEstilo.sensitive = ajustes.get_string('estilo') === 'cor');
    ver();
    ajustes.connect('changed::estilo', ver);
    p.add(grupo('Ícones dos aplicativos na dock', [
        escolha(ajustes, 'tema', 'Tema de ícones', [['', 'Seguir o sistema'], ...temasInstalados()]),
        escolha(ajustes, 'estilo', 'Aparência', [['original', 'Original'], ['cinza', 'Preto e branco'], ['cor', 'Cor única']]),
        corEstilo,
    ]));
    p.add(redefinir(ajustes, 'Voltar os ícones ao padrão', 'Ícones: padrão restaurado'));
    return p;
}

function paginaAnimacoes(ajustes, topo, dock) {
    const p = new Adw.PreferencesPage({title: 'Animações', icon_name: 'media-playback-start-symbolic'});
    const ligar = (chave, linha) => {
        ajustes.bind(chave, linha, 'sensitive', Gio.SettingsBindFlags.GET);
        return linha;
    };
    p.add(grupo('Ícones que crescem', [
        chaveLiga(ajustes, 'crescer', 'Crescer ao passar o mouse', 'Vale para o lançador e os aplicativos da dock'),
        ligar('crescer', controle(ajustes, 'crescer-tamanho', 'Tamanho', 'Em relação ao tamanho normal', '%')),
        ligar('crescer', chaveLiga(ajustes, 'crescer-vizinhos', 'Efeito de onda', 'Os ícones ao lado também crescem um pouco')),
    ]));
    p.add(grupo('Prévia das janelas', [
        chaveLiga(ajustes, 'previa', 'Mostrar miniaturas', 'Ao parar o mouse sobre um aplicativo aberto'),
        ligar('previa', controle(ajustes, 'previa-tamanho', 'Largura das miniaturas', null, ' px')),
        ligar('previa', controle(ajustes, 'previa-espera', 'Tempo até aparecer', null, ' ms')),
    ]));
    const modos = [['nunca', 'Nunca'], ['janelas', 'Quando uma janela encostar'], ['sempre', 'Sempre']];
    const barras = grupo('Esconder as barras', [
        escolha(topo, 'esconder', 'Barra do topo', modos),
        escolha(dock, 'esconder', 'Dock', modos),
        controle(ajustes, 'esconder-espera', 'Tempo até esconder', null, ' ms'),
        controle(ajustes, 'esconder-duracao', 'Duração do movimento', null, ' ms'),
    ]);
    barras.description = 'Para trazer a barra de volta, empurre o mouse contra a borda da tela';
    p.add(barras);
    p.add(redefinir(ajustes, 'Voltar as animações ao padrão', 'Animações: padrão restaurado',
        [topo, dock].map(a => [a, ['esconder']])));
    return p;
}

export default class Preferencias extends ExtensionPreferences {
    async fillPreferencesWindow(janela) {
        const id = this.metadata['settings-schema'];
        const geral = this.getSettings();
        const [topo, dock, linhas, icones, animacoes] = ['topo', 'dock', 'linhas', 'icones', 'animacoes']
            .map(parte => this.getSettings(`${id}.${parte}`));
        const perfis = new Perfis(this.dir);
        janela.set_default_size(1140, 840);

        janela.add(paginaPerfis(janela, perfis));
        janela.add(paginaBarra(geral, topo, 'Barra do topo', 'go-top-symbolic', 'de cima'));
        janela.add(paginaBarra(geral, dock, 'Dock', 'go-bottom-symbolic', 'de baixo'));
        janela.add(paginaLinhas(geral, linhas));
        janela.add(paginaIcones(icones, this.path));
        janela.add(paginaAnimacoes(animacoes, topo, dock));

        const onde = [['topo', 'Barra do topo'], ['dock', 'Dock']];
        const p = new Adw.PreferencesPage({title: 'Geral', icon_name: 'preferences-system-symbolic'});
        p.add(sobre(this.metadata, this.path));
        p.add(grupo('Tema', [escolha(geral, 'tema', 'Cores das barras', [
            ['sistema', 'Seguir o sistema'], ['claro', 'Sempre claro'], ['escuro', 'Sempre escuro']])]));
        const ligar = linha => {
            geral.bind('cores-automaticas', linha, 'sensitive', Gio.SettingsBindFlags.GET);
            return linha;
        };
        p.add(grupo('Cores automáticas', [
            chaveLiga(geral, 'cores-automaticas', 'Combinar com o papel de parede', 'As cores mudam junto com a imagem à mostra. As suas ficam guardadas'),
            ligar(chaveLiga(geral, 'cores-automaticas-barras', 'Nas barras', 'Fundo, texto e ícones')),
            ligar(chaveLiga(geral, 'cores-automaticas-linhas', 'Nas linhas', 'Contorno e separadores da dock')),
        ]));
        p.add(grupo('Onde mostrar', [
            escolha(geral, 'relogio', 'Data e hora', onde),
            escolha(geral, 'sistema', 'Rede, som e bateria', onde),
            escolha(geral, 'areas', 'Áreas de trabalho', onde),
        ]));
        p.add(restaurarTudo(janela, [geral, topo, dock, linhas, icones, animacoes], perfis));
        janela.add(p);

        juntarPrevia(janela, {geral, topo, dock, linhas, icones, animacoes}, this.path, perfis);
    }
}

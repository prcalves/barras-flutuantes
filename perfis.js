// Perfis: o visual completo das barras, das linhas, dos ícones e do papel de parede em
// um arquivo. Usado pela extensão e pela janela de ajustes; só depende de Gio e GLib.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const BARRAS = 'org.gnome.shell.extensions.barras-flutuantes';
const AURORA = 'org.gnome.shell.extensions.aurora-viva';
const UUID_AURORA = 'aurora-viva@prcalves.github.io';
const FORMATO = 1;
const IMAGEM = /^[^/]+\.(png|jpe?g|webp|svg|jxl|avif)$/i;
export const ANTERIOR = 'antes-da-troca';
export const EXTENSAO_ARQUIVO = '.visual';

// De fora ficam o que não é aparência: controle interno e consumo de energia.
const GRUPOS = {
    'geral': {id: BARRAS, exceto: ['extensoes-pausadas']},
    'topo': {id: `${BARRAS}.topo`},
    'dock': {id: `${BARRAS}.dock`},
    'linhas': {id: `${BARRAS}.linhas`},
    'icones': {id: `${BARRAS}.icones`},
    'animacoes': {id: `${BARRAS}.animacoes`},
    'aurora': {id: AURORA, exceto: ['quadros', 'qualidade', 'bateria']},
    'fundo': {
        id: 'org.gnome.desktop.background',
        somente: ['picture-uri', 'picture-uri-dark', 'picture-options', 'primary-color',
            'secondary-color', 'color-shading-type'],
    },
};

const pasta = (...partes) => Gio.File.new_for_path(GLib.build_filenamev(partes));

function criarPasta(dir) {
    GLib.mkdir_with_parents(dir.get_path(), 0o700);
    return dir;
}

function listar(dir) {
    const nomes = [];
    try {
        for (const info of dir.enumerate_children('standard::name,standard::type',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null)) {
            if (info.get_file_type() === Gio.FileType.REGULAR)
                nomes.push(info.get_name());
        }
    } catch { /* pasta ausente */ }
    return nomes.sort((a, b) => a.localeCompare(b));
}

const tipo = arquivo => arquivo.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
const ehArquivo = a => tipo(a) === Gio.FileType.REGULAR;

function executar(comando) {
    const processo = Gio.Subprocess.new(comando,
        Gio.SubprocessFlags.STDERR_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE);
    return new Promise((ok, erro) => processo.communicate_utf8_async(null, null, (p, res) => {
        try {
            const [, , detalhes] = p.communicate_utf8_finish(res);
            if (!p.get_successful())
                throw new Error(detalhes?.trim() || `${comando[0]} falhou`);
            ok();
        } catch (e) {
            erro(e);
        }
    }));
}

function copiar(origem, destino) {
    return new Promise((ok, erro) => origem.copy_async(destino, Gio.FileCopyFlags.OVERWRITE,
        GLib.PRIORITY_DEFAULT, null, null, (a, res) => {
            try {
                ok(a.copy_finish(res));
            } catch (e) {
                erro(e);
            }
        }));
}

function apagar(dir) {
    try {
        for (const info of dir.enumerate_children('standard::name,standard::type',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null)) {
            const filho = dir.get_child(info.get_name());
            if (info.get_file_type() === Gio.FileType.DIRECTORY)
                apagar(filho);
            else
                filho.delete(null);
        }
        dir.delete(null);
    } catch (e) {
        console.warn(`Barras flutuantes: não apagou ${dir.get_path()}: ${e.message}`);
    }
}

export class Perfis {
    // dir: pasta da extensão. config e dados só mudam nos testes.
    constructor(dir, config = GLib.get_user_config_dir(), dados = GLib.get_user_data_dir()) {
        this._dir = dir;
        this._dirAurora = dir.get_parent().get_child(UUID_AURORA);
        this.pasta = pasta(config, 'barras-flutuantes', 'perfis');
        this._importados = pasta(dados, 'barras-flutuantes', 'importados');
        this._esquemas = new Map();
    }

    _esquema(id) {
        if (!this._esquemas.has(id)) {
            const padrao = Gio.SettingsSchemaSource.get_default();
            const base = id.startsWith(BARRAS) ? this._dir : id === AURORA ? this._dirAurora : null;
            const schemas = base?.get_child('schemas');
            const fonte = schemas?.get_child('gschemas.compiled').query_exists(null)
                ? Gio.SettingsSchemaSource.new_from_directory(schemas.get_path(), padrao, false)
                : padrao;
            this._esquemas.set(id, fonte.lookup(id, true));
        }
        return this._esquemas.get(id);
    }

    // Um objeto novo a cada uso, para juntar as mudanças em uma gravação só.
    _abrir(grupo) {
        const {id, exceto = [], somente} = GRUPOS[grupo];
        const esquema = this._esquema(id);
        if (!esquema)
            return null;
        const chaves = (somente ?? esquema.list_keys()).filter(c =>
            esquema.has_key(c) && !exceto.includes(c));
        return {esquema, chaves, ajustes: new Gio.Settings({settings_schema: esquema})};
    }

    _shell() {
        return new Gio.Settings({schema_id: 'org.gnome.shell'});
    }

    _auroraLigada(shell) {
        return shell.get_strv('enabled-extensions').includes(UUID_AURORA) &&
            !shell.get_strv('disabled-extensions').includes(UUID_AURORA);
    }

    // --- Leitura

    capturar() {
        const ajustes = {};
        for (const grupo of Object.keys(GRUPOS)) {
            const aberto = this._abrir(grupo);
            if (aberto) {
                ajustes[grupo] = Object.fromEntries(aberto.chaves.map(c =>
                    [c, aberto.ajustes.get_value(c).print(true)]));
            }
        }
        return {
            formato: FORMATO,
            ajustes,
            papelAnimado: this._dirAurora.query_exists(null) ? this._auroraLigada(this._shell()) : null,
        };
    }

    _lerArquivo(arquivo) {
        const [, bytes] = arquivo.load_contents(null);
        const perfil = JSON.parse(new TextDecoder().decode(bytes));
        if (perfil?.formato !== FORMATO || typeof perfil.nome !== 'string' ||
            typeof perfil.ajustes !== 'object' || !perfil.ajustes)
            throw new Error('Este arquivo não é um perfil de visual compatível');
        return perfil;
    }

    // Lista os do usuário e, depois, os que vêm com a extensão.
    listar() {
        const ler = (dir, pronto) => listar(dir).filter(n => n.endsWith('.json')).map(n => {
            try {
                return {...this._lerArquivo(dir.get_child(n)), id: n.slice(0, -5), pronto};
            } catch (e) {
                console.warn(`Barras flutuantes: perfil ${n} ignorado: ${e.message}`);
                return null;
            }
        }).filter(p => p);
        const ordem = (a, b) => (a.id === ANTERIOR) - (b.id === ANTERIOR) || a.nome.localeCompare(b.nome);
        return [...ler(this.pasta, false).sort(ordem),
            ...ler(this._dir.get_child('perfis'), true).sort(ordem)];
    }

    // O perfil é o visual em uso quando tudo o que ele define está valendo.
    combina(perfil, atual = this.capturar()) {
        const animado = perfil.papelAnimado ?? null;
        if (animado !== null && atual.papelAnimado !== null && animado !== atual.papelAnimado)
            return false;
        return Object.entries(perfil.ajustes).every(([grupo, valores]) =>
            Object.entries(valores).every(([chave, texto]) =>
                (atual.ajustes[grupo]?.[chave] ?? texto) === texto));
    }

    // Perfil em uso, com preferência pelos do usuário; null se o visual não está salvo.
    emUso(lista = this.listar()) {
        const atual = this.capturar();
        return lista.find(p => p.id !== ANTERIOR && this.combina(p, atual)) ??
            lista.find(p => this.combina(p, atual)) ?? null;
    }

    // Papel de parede para a prévia dos ajustes: {imagem, recorte}, com caminhos ou null.
    // Quando a Aurora viva alterna imagens, vale a primeira.
    fundo(escuro) {
        const aurora = this._auroraLigada(this._shell()) && this._dirAurora.query_exists(null)
            ? this._abrir('aurora')?.ajustes : null;
        if (aurora?.get_string('fundo') === 'paisagem')
            return {imagem: this._dirAurora.get_child('texturas').get_child('paisagem.png').get_path(), recorte: null};
        const origem = aurora ? Gio.File.new_for_path(aurora.get_string('pasta')) : null;
        const imagens = origem ? listar(origem).filter(n => IMAGEM.test(n)) : [];
        if (imagens.length) {
            const uma = aurora.get_string('imagem');
            const nome = imagens.includes(uma) ? uma : imagens[0];
            return {imagem: origem.get_child(nome).get_path(),
                recorte: this._recorte(origem, nome)?.get_path() ?? null};
        }
        const {ajustes} = this._abrir('fundo');
        const uri = ajustes.get_string(escuro ? 'picture-uri-dark' : 'picture-uri');
        return {imagem: uri ? Gio.File.new_for_uri(uri).get_path() : null, recorte: null};
    }

    // Imagem que marca as pessoas, ao lado da original ou junto da Aurora viva.
    _recorte(origem, nome) {
        const recorte = `${nome.replace(/\.[^.]+$/, '')}.png`;
        return [origem.get_child('.mascaras'), this._dirAurora.get_child('mascaras')]
            .map(l => l.get_child(recorte)).find(a => a.query_exists(null)) ?? null;
    }

    // --- Gravação

    _gravar(id, perfil) {
        criarPasta(this.pasta);
        const texto = JSON.stringify(perfil, null, 2);
        this.pasta.get_child(`${id}.json`).replace_contents(new TextEncoder().encode(`${texto}\n`),
            null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        return id;
    }

    _idLivre(nome) {
        const base = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
            .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'perfil';
        for (let n = 1; ; n++) {
            const id = n === 1 ? base : `${base}-${n}`;
            if (id !== ANTERIOR && !this.pasta.get_child(`${id}.json`).query_exists(null) &&
                !this._importados.get_child(id).query_exists(null))
                return id;
        }
    }

    _nomeLivre(nome) {
        const limpo = nome.trim().replace(/\s+/g, ' ').slice(0, 40) || 'Meu visual';
        const usados = new Set(this.listar().map(p => p.nome));
        let livre = limpo;
        for (let n = 2; usados.has(livre); n++)
            livre = `${limpo} ${n}`;
        return livre;
    }

    salvar(nome) {
        const livre = this._nomeLivre(nome);
        return this._gravar(this._idLivre(livre), {nome: livre, ...this.capturar()});
    }

    substituir(id) {
        const {nome} = this._lerArquivo(this.pasta.get_child(`${id}.json`));
        this._gravar(id, {nome, ...this.capturar()});
    }

    // No primeiro uso, guarda o visual que já existe.
    criarPrimeiro() {
        if (this.pasta.query_exists(null))
            return;
        try {
            this.salvar('Meu visual');
        } catch (e) {
            console.warn(`Barras flutuantes: não salvou o visual inicial: ${e.message}`);
        }
    }

    excluir(id) {
        this.pasta.get_child(`${id}.json`).trash(null);
        // As imagens importadas ficam enquanto algum visual ainda as usa.
        const imagens = this._importados.get_child(id);
        const usos = JSON.stringify([this.capturar(), ...this.listar()]);
        if (imagens.query_exists(null) && !usos.includes(`${imagens.get_path()}/`) &&
            !usos.includes(`${imagens.get_uri()}/`))
            imagens.trash(null);
    }

    // Um visual ajustado à mão e não salvo não se perde com uma troca.
    guardarAtual(lista = this.listar()) {
        const atual = this.capturar();
        if (!lista.some(p => p.id !== ANTERIOR && this.combina(p, atual)))
            this._gravar(ANTERIOR, {nome: 'Antes da última troca', ...atual});
    }

    aplicar(id) {
        const lista = this.listar();
        const perfil = lista.find(p => p.id === id);
        if (!perfil)
            throw new Error('Este perfil não existe mais');
        this.guardarAtual(lista);

        for (const [grupo, valores] of Object.entries(perfil.ajustes)) {
            const aberto = GRUPOS[grupo] ? this._abrir(grupo) : null;
            if (!aberto)
                continue;
            aberto.ajustes.delay();
            for (const [chave, texto] of Object.entries(valores)) {
                const valor = aberto.chaves.includes(chave)
                    ? this._valor(aberto.esquema.get_key(chave), texto) : null;
                if (valor && !valor.equal(aberto.ajustes.get_value(chave)))
                    aberto.ajustes.set_value(chave, valor);
            }
            aberto.ajustes.apply();
        }
        this._ligarAurora(perfil.papelAnimado);
        return perfil.nome;
    }

    // Converte o texto do arquivo e recusa o que o ajuste não aceita.
    _valor(chave, texto) {
        try {
            const valor = GLib.Variant.parse(chave.get_value_type(), texto, null, null);
            return chave.range_check(valor) ? valor : null;
        } catch {
            return null;
        }
    }

    _ligarAurora(ligar) {
        const shell = this._shell();
        if (typeof ligar !== 'boolean' || !this._dirAurora.query_exists(null) ||
            ligar === this._auroraLigada(shell))
            return;
        const lista = (chave, incluir) => {
            const outras = shell.get_strv(chave).filter(u => u !== UUID_AURORA);
            shell.set_strv(chave, incluir ? [...outras, UUID_AURORA] : outras);
        };
        lista('disabled-extensions', !ligar);
        lista('enabled-extensions', ligar);
    }

    // --- Levar para outro computador

    // O arquivo é um tar com o perfil e as imagens de que ele precisa.
    async exportar(id, destino) {
        const perfil = this.listar().find(p => p.id === id);
        if (!perfil)
            throw new Error('Este perfil não existe mais');
        const ler = (grupo, chave, padrao = '') => {
            const texto = perfil.ajustes[grupo]?.[chave];
            return texto ? GLib.Variant.parse(null, texto, null, null).deepUnpack() : padrao;
        };
        const temp = Gio.File.new_for_path(GLib.Dir.make_tmp('visual-XXXXXX'));
        try {
            const arquivos = {};
            const juntar = (origem, sub, nome) => {
                if (!origem.query_exists(null))
                    return null;
                criarPasta(temp.resolve_relative_path(sub)).get_child(nome)
                    .make_symbolic_link(origem.get_path(), null);
                return `${sub}/${nome}`;
            };

            const dirImagens = ler('aurora', 'pasta');
            if (dirImagens && ler('aurora', 'fundo') !== 'paisagem') {
                const origem = Gio.File.new_for_path(dirImagens);
                const todas = listar(origem).filter(n => IMAGEM.test(n));
                const uma = ler('aurora', 'imagem');
                for (const nome of todas.includes(uma) ? [uma] : todas) {
                    juntar(origem.get_child(nome), 'imagens', nome);
                    arquivos.imagens = true;
                    const recorte = this._recorte(origem, nome);
                    if (recorte)
                        juntar(recorte, 'recortes', recorte.get_basename());
                }
            }
            for (const chave of ['picture-uri', 'picture-uri-dark']) {
                const uri = ler('fundo', chave);
                const origem = uri.startsWith('file:') ? Gio.File.new_for_uri(uri) : null;
                const final = /\.[a-z0-9]+$/i.exec(uri)?.[0] ?? '';
                if (origem && IMAGEM.test(`x${final}`))
                    arquivos[chave] = juntar(origem, 'fundo', `${chave}${final}`);
            }
            if (ler('icones', 'lancador') === 'arquivo') {
                const origem = Gio.File.new_for_path(ler('icones', 'lancador-arquivo'));
                if (IMAGEM.test(origem.get_basename()))
                    arquivos.lancador = juntar(origem, 'icone', origem.get_basename());
            }

            const {nome, formato, ajustes, papelAnimado} = perfil;
            temp.get_child('perfil.json').replace_contents(
                new TextEncoder().encode(JSON.stringify({nome, formato, ajustes, papelAnimado, arquivos})),
                null, false, Gio.FileCreateFlags.NONE, null);
            // Grava ao lado e só troca no fim, para nunca deixar um arquivo pela metade.
            const parcial = `${destino.get_path()}.parcial`;
            await executar(['tar', '--create', '--dereference', '--owner=0', '--group=0',
                `--file=${parcial}`, `--directory=${temp.get_path()}`, '.']);
            Gio.File.new_for_path(parcial).move(destino, Gio.FileCopyFlags.OVERWRITE, null, null);
        } finally {
            apagar(temp);
        }
    }

    // Acrescenta o perfil à lista, sem aplicar. O conteúdo do arquivo não é confiável:
    // só entram imagens comuns e ajustes conhecidos.
    async importar(arquivo) {
        // Na pasta de dados, porque /tmp pode ficar na memória e as imagens são grandes.
        criarPasta(this._importados);
        const temp = criarPasta(this._importados.get_child(`.lendo-${GLib.uuid_string_random()}`));
        let destino = null;
        try {
            try {
                await executar(['tar', '--extract', '--no-same-owner', '--no-same-permissions',
                    `--file=${arquivo.get_path()}`, `--directory=${temp.get_path()}`]);
            } catch {
                throw new Error('Não consegui abrir este arquivo de visual');
            }
            if (!ehArquivo(temp.get_child('perfil.json')))
                throw new Error('Este arquivo não é um perfil de visual');
            const perfil = this._lerArquivo(temp.get_child('perfil.json'));
            const nome = this._nomeLivre(perfil.nome);
            const id = this._idLivre(nome);
            const ajustes = this._filtrar(perfil.ajustes);
            destino = this._importados.get_child(id);

            const trazer = async (sub, para) => {
                const origem = temp.get_child(sub);
                if (tipo(origem) !== Gio.FileType.DIRECTORY)
                    return [];
                const nomes = listar(origem).filter(n => IMAGEM.test(n));
                if (nomes.length)
                    criarPasta(para);
                for (const n of nomes)
                    await copiar(origem.get_child(n), para.get_child(n));
                return nomes;
            };
            const definir = (grupo, chave, texto) => {
                (ajustes[grupo] ??= {})[chave] = GLib.Variant.new_string(texto).print(true);
            };
            const existe = (grupo, chave, abrir) => {
                const texto = ajustes[grupo]?.[chave];
                if (texto && !abrir(GLib.Variant.parse(null, texto, null, null).deepUnpack()))
                    delete ajustes[grupo][chave];
            };

            const imagens = destino.get_child('imagens');
            if ((await trazer('imagens', imagens)).length) {
                await trazer('recortes', imagens.get_child('.mascaras'));
                definir('aurora', 'pasta', imagens.get_path());
            } else {
                existe('aurora', 'pasta', c => GLib.file_test(c, GLib.FileTest.IS_DIR));
            }
            const fundos = await trazer('fundo', destino.get_child('fundo'));
            for (const chave of ['picture-uri', 'picture-uri-dark']) {
                const n = fundos.find(f => f.replace(/\.[^.]+$/, '') === chave);
                if (n)
                    definir('fundo', chave, destino.get_child('fundo').get_child(n).get_uri());
                else
                    existe('fundo', chave, u => !u || Gio.File.new_for_uri(u).query_exists(null));
            }
            const [icone] = await trazer('icone', destino.get_child('icone'));
            if (icone)
                definir('icones', 'lancador-arquivo', destino.get_child('icone').get_child(icone).get_path());

            const papelAnimado = typeof perfil.papelAnimado === 'boolean' ? perfil.papelAnimado : null;
            this._gravar(id, {nome, formato: FORMATO, ajustes, papelAnimado});
            return nome;
        } catch (e) {
            if (destino?.query_exists(null))
                apagar(destino);
            throw e;
        } finally {
            apagar(temp);
        }
    }

    // Mantém só ajustes conhecidos e com valores válidos, no mesmo texto que capturar() gera.
    _filtrar(ajustes) {
        const limpos = {};
        for (const grupo of Object.keys(GRUPOS)) {
            const aberto = ajustes[grupo] ? this._abrir(grupo) : null;
            if (!aberto)
                continue;
            limpos[grupo] = {};
            for (const chave of aberto.chaves) {
                const texto = ajustes[grupo][chave];
                const valor = typeof texto === 'string'
                    ? this._valor(aberto.esquema.get_key(chave), texto) : null;
                if (valor)
                    limpos[grupo][chave] = valor.print(true);
            }
        }
        return limpos;
    }
}

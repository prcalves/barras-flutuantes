// Temas de ícones e ícone do lançador. Usado pela extensão e pela janela de ajustes;
// só depende de Gio e GLib.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const LOGO_UBUNTU = '/usr/share/icons/Yaru/scalable/places/start-here-symbolic.svg';

export function pastasDeTemas() {
    return [
        GLib.build_filenamev([GLib.get_home_dir(), '.icons']),
        ...[GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()]
            .map(p => GLib.build_filenamev([p, 'icons'])),
    ];
}

const existe = caminho => GLib.file_test(caminho, GLib.FileTest.IS_REGULAR);

// Procura ícones em um tema específico, sem trocar o tema do sistema.
export class Tema {
    constructor(nome) {
        this._pastas = [];
        this._cache = new Map();
        const vistos = new Set(['hicolor']);
        const fila = [nome];
        while (fila.length && vistos.size < 12) {
            const atual = fila.shift();
            if (!atual || vistos.has(atual) || atual.includes('/'))
                continue;
            vistos.add(atual);
            fila.push(...this._lerTema(atual));
        }
    }

    _lerTema(nome) {
        for (const base of pastasDeTemas()) {
            const raiz = GLib.build_filenamev([base, nome]);
            const kf = new GLib.KeyFile();
            try {
                kf.load_from_file(`${raiz}/index.theme`, GLib.KeyFileFlags.NONE);
            } catch {
                continue;
            }
            const ler = (g, c) => {
                try {
                    return kf.get_string(g, c);
                } catch {
                    return '';
                }
            };
            const lista = ler('Icon Theme', 'Directories').split(',')
                .concat(ler('Icon Theme', 'ScaledDirectories').split(','))
                .filter(d => d && /^(Applications|Places)$/i.test(ler(d, 'Context')))
                .map(d => {
                    const vetor = /scalable/i.test(ler(d, 'Type')) || /scalable/.test(d);
                    const tam = (parseInt(ler(d, 'Size')) || 0) * (parseInt(ler(d, 'Scale')) || 1);
                    return {pasta: `${raiz}/${d}`, peso: vetor ? 10000 + tam : tam};
                })
                .sort((a, b) => b.peso - a.peso);
            this._pastas.push(...lista.map(l => l.pasta));
            return ler('Icon Theme', 'Inherits').split(',').map(t => t.trim());
        }
        return [];
    }

    procurar(nomes) {
        const chave = nomes.join('|');
        if (!this._cache.has(chave))
            this._cache.set(chave, this._procurar(nomes));
        return this._cache.get(chave);
    }

    _procurar(nomes) {
        for (const nome of nomes) {
            for (const pasta of this._pastas) {
                for (const ext of ['svg', 'png']) {
                    const caminho = `${pasta}/${nome}.${ext}`;
                    if (existe(caminho))
                        return new Gio.FileIcon({file: Gio.File.new_for_path(caminho)});
                }
            }
        }
        return null;
    }
}

export function nomesDoApp(app) {
    const nomes = [];
    const icone = app.get_icon();
    if (icone instanceof Gio.ThemedIcon)
        nomes.push(...icone.get_names());
    const id = app.get_id().replace(/\.desktop$/, '');
    // Nos snaps o id vem como pacote_app e o ícone é um arquivo fixo.
    nomes.push(id, ...id.split('_'));
    return [...new Set(nomes)].filter(n => n && !n.includes('/'));
}

// Ícone do botão que abre a lista de aplicativos.
export function iconeDoLancador(ajustes, pasta, tema) {
    const qual = ajustes.get_string('lancador');
    const proprio = nome => new Gio.FileIcon({
        file: Gio.File.new_for_path(`${pasta}/icones/${nome}-symbolic.svg`),
    });
    if (qual === 'arquivo') {
        const caminho = ajustes.get_string('lancador-arquivo');
        return existe(caminho)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(caminho)}) : proprio('grade');
    }
    if (qual === 'tema') {
        return tema?.procurar(['start-here', 'distributor-logo']) ??
            new Gio.ThemedIcon({names: ['start-here', 'start-here-symbolic']});
    }
    if (qual === 'ubuntu') {
        return existe(LOGO_UBUNTU)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(LOGO_UBUNTU)})
            : new Gio.ThemedIcon({name: 'start-here-symbolic'});
    }
    return proprio(qual);
}

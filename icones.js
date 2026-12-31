// Ícones da dock: tema próprio, aparência e lançador.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import St from 'gi://St';

import {CaixaIcone} from './ampliar.js';
import {Tema, iconeDoLancador, nomesDoApp} from './temas.js';

const NOME_EFEITO = 'bf-estilo';

export class FonteDeIcones {
    constructor(ajustes, pasta) {
        this._ajustes = ajustes;
        this._pasta = pasta;
        this._nome = '';
        this._tema = null;
        this._fator = 1;
    }

    // Devolve true quando os ícones precisam ser recriados.
    atualizar() {
        const nome = this._ajustes.get_string('tema');
        if (nome === this._nome)
            return false;
        this._nome = nome;
        this._tema = nome ? new Tema(nome) : null;
        return true;
    }

    // Até quanto os ícones crescem. Devolve true quando eles precisam ser recriados.
    definirFator(fator) {
        const mudou = fator !== this._fator;
        this._fator = fator;
        return mudou;
    }

    criar(app, tamanho) {
        const gicon = this._tema?.procurar(nomesDoApp(app));
        return new CaixaIcone(t => gicon
            ? new St.Icon({gicon, icon_size: t})
            : app.create_icon_texture(t), tamanho, this._fator);
    }

    aplicarEstilo(ator) {
        const estilo = this._ajustes.get_string('estilo');
        const cor = this._ajustes.get_string('estilo-cor');
        const marca = `${estilo}${cor}`;
        if (ator._bfEstilo === marca)
            return;
        ator._bfEstilo = marca;
        ator.remove_effect_by_name(NOME_EFEITO);
        if (estilo === 'cinza') {
            ator.add_effect_with_name(NOME_EFEITO, new Clutter.DesaturateEffect({factor: 1}));
        } else if (estilo === 'cor') {
            const [ok, tint] = Cogl.Color.from_string(cor);
            if (ok)
                ator.add_effect_with_name(NOME_EFEITO, new Clutter.ColorizeEffect({tint}));
        }
    }

    lancador() {
        return iconeDoLancador(this._ajustes, this._pasta, this._tema);
    }
}

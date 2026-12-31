// Linhas da dock: contorno e separadores.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {desenharContorno, desenharSeparador, folga, larguraSeparador} from './tracos.js';

export const Contorno = GObject.registerClass(
class BFContorno extends St.DrawingArea {
    _init(alvo) {
        super._init({name: 'bfContorno', reactive: false, visible: false});
        this._lados = [
            [Clutter.BindCoordinate.X, -1], [Clutter.BindCoordinate.Y, -1],
            [Clutter.BindCoordinate.WIDTH, 2], [Clutter.BindCoordinate.HEIGHT, 2],
        ].map(([coordinate, fator]) => {
            const c = new Clutter.BindConstraint({source: alvo, coordinate});
            this.add_constraint(c);
            return [c, fator];
        });
    }

    definir(estilo, raio) {
        this._estilo = estilo;
        this._raio = raio;
        this._folga = folga(estilo, estilo.contornoEspessura);
        this._lados.forEach(([c, fator]) => (c.offset = fator * this._folga));
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [w, h] = this.get_surface_size();
        if (this._estilo)
            desenharContorno(cr, this._estilo, w, h, this._raio);
        cr.$dispose();
    }
});

export const Separador = GObject.registerClass(
class BFSeparador extends St.DrawingArea {
    _init(papel) {
        super._init({reactive: false, y_expand: true, visible: false});
        this.papel = papel;
    }

    definir(estilo, mostrar = true) {
        this._estilo = estilo;
        this.visible = mostrar && estilo.separadores[this.papel];
        this.width = larguraSeparador(estilo);
        this.queue_repaint();
    }

    get ocupado() {
        return this.visible ? this.width : 0;
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [w, h] = this.get_surface_size();
        if (this._estilo)
            desenharSeparador(cr, this._estilo, w, h);
        cr.$dispose();
    }
});

export function criarContorno(alvo) {
    const contorno = new Contorno(alvo);
    Main.layoutManager.addChrome(contorno, {trackFullscreen: true});
    // Fica atrás dos ícones, que passam por cima da linha quando crescem.
    Main.layoutManager.uiGroup.set_child_below_sibling(contorno, alvo);
    return contorno;
}

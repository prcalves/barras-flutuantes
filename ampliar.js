// Ícones da dock que crescem quando o ponteiro se aproxima.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import St from 'gi://St';

const ALCANCE = 2.6;    // distância, em ícones, até onde o efeito chega
const SUAVIDADE = 45;   // ms; quanto maior, mais lento o movimento

// Guarda o ícone em dois tamanhos: o grande só aparece ampliado, para não borrar.
export const CaixaIcone = GObject.registerClass(
class BFCaixaIcone extends St.Widget {
    _init(criar, tamanho, fator) {
        super._init({pivot_point: new Graphene.Point({x: 0.5, y: 1})});
        this.normal = criar(tamanho);
        this.add_child(this.normal);
        this.grande = null;
        if (fator > 1) {
            this.grande = criar(Math.round(tamanho * fator));
            this.grande.set({
                scale_x: 1 / fator, scale_y: 1 / fator, opacity: 0,
                pivot_point: new Graphene.Point({x: 0, y: 0}),
            });
            this.add_child(this.grande);
        }
    }

    get icones() {
        return [this.normal, this.grande].filter(i => i);
    }

    vfunc_get_preferred_width(altura) {
        return this.normal.get_preferred_width(altura);
    }

    vfunc_get_preferred_height(largura) {
        return this.normal.get_preferred_height(largura);
    }

    vfunc_allocate(caixa) {
        this.set_allocation(caixa);
        const [w, h] = caixa.get_size();
        this.normal.allocate(new Clutter.ActorBox({x1: 0, y1: 0, x2: w, y2: h}));
        this.grande?.allocate_preferred_size(0, 0);
    }

    ampliar(escala) {
        this.set_scale(escala, escala);
        if (!this.grande)
            return;
        const usar = escala > 1.02;
        this.grande.opacity = usar ? 255 : 0;
        this.normal.opacity = usar ? 0 : 255;
    }
});

export class Ampliacao {
    // itens(): lista de {ator, caixa}; caixa é nula nos separadores.
    constructor(dock, itens) {
        this._dock = dock;
        this._itens = itens;
        this._x = null;
        this._fator = 1;
        this._tempo = new Clutter.Timeline({actor: dock, duration: 1000, repeat_count: -1});
        this._quadroId = this._tempo.connect('new-frame', () => this._quadro(this._tempo.get_delta()));
        dock.connectObject(
            'motion-event', (_a, evento) => {
                this._mover(evento.get_coords()[0]);
                return Clutter.EVENT_PROPAGATE;
            },
            'notify::hover', () => {
                if (!dock.hover)
                    this.recolher();
            }, this);
    }

    definir(fator, vizinhos) {
        this._fator = fator;
        this._vizinhos = vizinhos;
        if (fator <= 1)
            this.recolher();
    }

    _mover(x) {
        if (this._fator <= 1)
            return;
        this._x = x - this._dock.get_transformed_position()[0];
        this._iniciar();
    }

    recolher() {
        this._x = null;
        this._iniciar();
    }

    _iniciar() {
        if (!St.Settings.get().enable_animations)
            this._quadro(Infinity);
        else if (!this._tempo.is_playing())
            this._tempo.start();
    }

    // Tamanho e desvio de cada item. O item sob o ponteiro fica no lugar e empurra os
    // outros só o necessário; as folgas entre os ícones absorvem o resto.
    _alvos(itens) {
        const parado = itens.map(() => [1, 0]);
        const total = this._dock.allocation.get_width();
        const passo = itens.find(i => i.app)?.ator.allocation.get_width() ?? 0;
        if (this._x === null || passo <= 0)
            return parado;

        const onda = d => {
            const u = d / (ALCANCE * passo);
            return u < 1 ? Math.cos(u * Math.PI / 2) ** 2 : 0;
        };
        const centros = [], larguras = [], escalas = [];
        for (const {ator, caixa} of itens) {
            let x = ator.allocation.x1;
            for (let p = ator.get_parent(); p && p !== this._dock; p = p.get_parent())
                x += p.allocation.x1;
            const largura = ator.allocation.get_width();
            const centro = x + largura / 2;
            const d = Math.abs(centro - this._x);
            const peso = !caixa ? 0 : this._vizinhos ? onda(d) : d <= largura / 2 ? 1 : 0;
            centros.push(centro);
            larguras.push(caixa ? caixa.width : 6);
            escalas.push(1 + (this._fator - 1) * peso);
        }

        // Menor distância entre dois itens seguidos para que não se cubram.
        const n = itens.length;
        const minima = i => {
            const j = i + 1;
            const folga = (larguras[i] + larguras[j]) / 2 + 3;
            const extra = ((escalas[i] - 1) * larguras[i] + (escalas[j] - 1) * larguras[j]) / 2;
            return Math.min(folga, centros[j] - centros[i]) + extra;
        };
        const pos = [...centros];
        const b = centros.findIndex(c => c > this._x);
        const dir = b < 0 ? n : b;
        if (dir > 0 && dir < n) {
            const vao = centros[dir] - centros[dir - 1];
            const falta = Math.max(0, minima(dir - 1) - vao);
            const parte = (this._x - centros[dir - 1]) / vao;
            pos[dir - 1] -= falta * parte;
            pos[dir] += falta * (1 - parte);
        }
        const paraDireita = de => {
            for (let i = de; i < n; i++)
                pos[i] = Math.max(pos[i], pos[i - 1] + minima(i - 1));
        };
        const paraEsquerda = de => {
            for (let i = de; i >= 0; i--)
                pos[i] = Math.min(pos[i], pos[i + 1] - minima(i));
        };
        paraDireita(Math.max(1, dir + 1));
        paraEsquerda(Math.min(n - 2, dir - 2));
        // Nas pontas, os itens param na borda da dock e empurram para dentro.
        const meia = i => larguras[i] * escalas[i] / 2 + 3;
        if (pos[n - 1] > total - meia(n - 1)) {
            pos[n - 1] = Math.max(centros[n - 1], total - meia(n - 1));
            paraEsquerda(n - 2);
        }
        if (pos[0] < meia(0)) {
            pos[0] = meia(0);
            paraDireita(1);
        }
        return pos.map((p, i) => [escalas[i], p - centros[i]]);
    }

    _quadro(delta) {
        const itens = this._itens().filter(i => i.ator.visible);
        const alvos = this._alvos(itens);
        const k = 1 - Math.exp(-delta / SUAVIDADE);
        let parado = true;
        itens.forEach(({ator, caixa}, i) => {
            const [escala, t] = alvos[i];
            const de = caixa?.scale_x ?? 1;
            const perto = Math.abs(escala - de) < 0.004 && Math.abs(t - ator.translation_x) < 0.2;
            parado &&= perto;
            caixa?.ampliar(perto ? escala : de + (escala - de) * k);
            ator.translation_x = perto ? t : ator.translation_x + (t - ator.translation_x) * k;
        });
        if (parado || delta === Infinity)
            this._tempo.stop();
    }

    destroy() {
        this._tempo.stop();
        this._tempo.disconnect(this._quadroId);
        this._tempo = null;
        this._dock.disconnectObject(this);
    }
}

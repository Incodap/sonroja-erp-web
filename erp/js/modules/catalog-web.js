// ═══════════════════════════════════════════════════════════════════════════
// Catálogo web — qué productos se ven en sonroja.com/catalogo
//
// Un interruptor por producto, como el Catálogo de AERA. La página pide la lista
// a la API cada vez que se abre, así que el cambio se ve al recargarla.
// El precio, la existencia y la foto salen del producto; aquí solo se decide si
// sale, en qué sección y, si hace falta, con qué nombre y descripción.
// Es aparte del estado Activo/Inactivo: ocultar algo de la página no impide
// venderlo en el punto de venta.
// ═══════════════════════════════════════════════════════════════════════════
import { api, friendlyError } from '../core/api.js';
import { me } from '../core/auth.js';
import { h, icon, fmt } from '../core/dom.js';
import { DataTable } from '../ui/table.js';
import { openModal, confirm, toast } from '../ui/overlay.js';
import { field, formData, showErrors, setLoading } from '../ui/widgets.js';

export const routes = ['/catalog-web'];
export const title = 'Catálogo web';
export const crumb = 'Inventario';
export const perms = ['products.read'];

const PAGINA = 'https://sonroja.com/catalogo/';

/** Las secciones de sonroja.com/catalogo (las mismas del CHECK en la base). */
export const SECCIONES = [
  ['lubricantes', 'Lubricantes y juego oral'], ['potenciadores', 'Potenciadores'], ['para-el', 'Para él'], ['juego-anal', 'Juego anal'],
  ['juegos-de-poder', 'Juegos de poder'], ['bienestar-intimo', 'Bienestar íntimo'], ['dildos', 'Dildos'], ['vibradores', 'Vibradores'],
].map(([value, label]) => ({ value, label }));
const nombreSeccion = (v) => SECCIONES.find(s => s.value === v)?.label;
const nombreWeb = (p) => p.web_name || p.name;

export async function render(root) {
  const puede = me.can('products.update');
  const resumen = h('div.row.gap-2.mb-4', { style: { flexWrap: 'wrap' } });
  const head = h('div.page-head',
    h('div', h('h1.page-head__title', 'Catálogo web'),
      h('p.page-head__sub', 'Lo que se ve en sonroja.com/catalogo. Prende o apaga cada producto: el cambio se ve al recargar la página. El precio, la existencia y la foto salen del producto.')),
    h('div.page-head__actions', h('a.btn.btn--secondary', { href: PAGINA, target: '_blank', rel: 'noopener' }, icon('eye'), 'Ver la página')));
  const box = h('div');
  root.append(head, resumen, box);

  const table = new DataTable({
    id: 'catalog-web', endpoint: '/products', defaultSort: 'name', params: { active: 'true' }, searchPlaceholder: 'Nombre, SKU o código de barras…',
    selectable: puede, emptyTitle: 'Nada con esos filtros', emptyText: 'Cambia los filtros para ver otros productos.', emptyIcon: 'tag',
    filters: [
      { key: 'web', label: 'Página', type: 'select', options: [{ value: 'true', label: 'En la página' }, { value: 'false', label: 'Ocultos' }] },
      { key: 'stock_status', label: 'Existencia', type: 'select', options: [{ value: 'IN', label: 'Con existencia' }, { value: 'OUT', label: 'Agotados' }] },
    ],
    bulkActions: puede ? [
      { label: 'Mostrar en la página', onClick: async (rows, t) => { await enLote(rows, true); t.clearSelection(); actualizar(); } },
      { label: 'Ocultar de la página', onClick: async (rows, t) => { await enLote(rows, false); t.clearSelection(); actualizar(); } },
    ] : [],
    columns: [
      { key: 'name', label: 'Producto', render: r => h('div.row.gap-2', { style: { flexWrap: 'nowrap', opacity: r.web_visible ? 1 : 0.6 } },
        h('div.thumb', r.image_url ? h('img', { src: r.image_url, alt: '', loading: 'lazy' }) : icon('box')),
        h('div', { style: { minWidth: 0 } }, h('div.cell-main.truncate', { style: { maxWidth: '320px' } }, nombreWeb(r)),
          h('div.cell-sub', [r.web_name && r.web_name !== r.name ? `En el ERP: ${r.name}` : null, r.sku].filter(Boolean).join(' · ')))) },
      { key: 'web_category', label: 'Sección', sortable: false, hideSm: true, render: r => nombreSeccion(r.web_category) || h('span.text-3', 'Sin sección') },
      { key: 'price', label: 'Precio', num: true, render: r => h('b', fmt.money(r.price)) },
      { key: 'stock', label: 'Existencia', num: true, render: r => r.stock > 0 ? h('b', fmt.int(r.stock)) : h('span.badge.badge--warning', 'Agotado') },
      { key: 'web_visible', label: 'En la página', sortable: false, render: r => interruptor(r) },
    ],
    onRow: (r) => puede ? abrirFicha(r, actualizar) : null,
  }).mount(box);

  function interruptor(r) {
    const input = h('input', { type: 'checkbox', checked: !!r.web_visible, disabled: !puede, 'aria-label': `${nombreWeb(r)} en la página` });
    const label = h('label.switch', { onclick: e => e.stopPropagation(), title: puede ? '' : 'Tu rol no puede cambiar el catálogo web' },
      input, h('span.switch__track'), h('span.text-sm', r.web_visible ? 'Sí' : 'No'));
    input.addEventListener('change', async () => {
      input.checked = !!r.web_visible; // se marca hasta que el servidor confirme
      if (await cambiar(r, !r.web_visible)) actualizar();
    });
    return label;
  }

  function actualizar() { table.reload(); contar(); }

  async function contar() {
    try {
      const total = (q) => api.get('/products', { active: 'true', size: 1, ...q }).then(x => x.total);
      const [visibles, ocultos, agotados] = await Promise.all([total({ web: 'true' }), total({ web: 'false' }), total({ web: 'true', stock_status: 'OUT' })]);
      const chip = (texto, n, filtros, tono = '') => h(`button.btn.btn--sm.${tono || 'btn--secondary'}`, { type: 'button', onclick: () => {
        table.state.filters = filtros; table.state.q = ''; table.state.page = 1; table.persist(); table.renderTools(); table.load();
      } }, `${texto}: ${fmt.int(n)}`);
      resumen.replaceChildren(
        chip('En la página', visibles, { web: 'true' }),
        chip('Ocultos', ocultos, { web: 'false' }),
        agotados ? chip('En la página y agotados', agotados, { web: 'true', stock_status: 'OUT' }, 'btn--soft') : null,
      );
    } catch { /* el resumen es ayuda, no bloquea la tabla */ }
  }
  contar();
}

/** Prende o apaga un producto. Prender uno sin sección abre la ficha para elegirla. */
async function cambiar(r, mostrar) {
  if (mostrar && !r.web_category) return abrirFicha(r, null, true);
  if (!mostrar && !(await confirm({
    title: `Ocultar “${nombreWeb(r)}” de la página`,
    text: 'Deja de aparecer en sonroja.com. Lo puedes seguir vendiendo en la tienda, los pedidos que ya te llegaron no cambian y puedes volver a mostrarlo cuando quieras.',
    confirmText: 'Ocultar de la página', danger: true,
  }))) return false;
  try {
    await api.patch(`/products/${r.id}`, { web_visible: mostrar });
    toast(mostrar ? `“${nombreWeb(r)}” ya se ve en la página.` : `“${nombreWeb(r)}” ya no aparece en la página.`);
    return true;
  } catch (e) { toast.error(friendlyError(e)); return false; }
}

async function enLote(rows, mostrar) {
  const res = await Promise.allSettled(rows.map(r => api.patch(`/products/${r.id}`, { web_visible: mostrar })));
  const malos = res.filter(x => x.status === 'rejected');
  const n = rows.length - malos.length;
  const verbo = mostrar ? 'en la página' : 'ocultos';
  if (!malos.length) toast(`${fmt.plural(n, 'producto', 'productos')} ${verbo}.`);
  else toast.error(`${n} ${verbo}; ${malos.length} no: ${friendlyError(malos[0].reason)}${mostrar ? ' Ábrelos para elegirles sección.' : ''}`, { timeout: 9000 });
}

/** Ficha web: si sale, en qué sección, y nombre/descripción para la página (vacíos = los del ERP). */
export function abrirFicha(p, onDone, prender = false) {
  return new Promise((resolve) => {
    const form = h('form', { onsubmit: e => e.preventDefault() });
    const f = {
      visible: field({ type: 'switch', name: 'web_visible', label: 'Mostrar en la página', value: prender || !!p.web_visible }),
      seccion: field({ type: 'select', name: 'web_category', label: 'Sección de la página', required: true, placeholder: 'Elige una sección…', options: SECCIONES, value: p.web_category || '' }),
      nombre: field({ name: 'web_name', label: 'Nombre en la página', value: p.web_name || '', placeholder: p.name, hint: 'Déjalo vacío para usar el nombre del ERP.' }),
      descripcion: field({ type: 'textarea', name: 'web_description', label: 'Descripción en la página', rows: 4, value: p.web_description || '', placeholder: p.description || '', hint: 'Déjala vacía para usar la descripción del ERP.' }),
    };
    form.append(
      h('div.row.gap-3.mb-4', { style: { flexWrap: 'nowrap', alignItems: 'center' } },
        h('div.thumb', p.image_url ? h('img', { src: p.image_url, alt: '' }) : icon('box')),
        h('div.text-sm.text-2', `${fmt.money(p.price)} · ${p.stock > 0 ? `${fmt.int(p.stock)} en existencia` : 'agotado'}. El precio, la existencia y la foto se cambian en el producto.`)),
      h('div.form-grid', h('div.span-2', f.visible), f.seccion, f.nombre, h('div.span-2', f.descripcion)));
    let guardado = false;
    openModal({
      title: nombreWeb(p), sub: 'Catálogo web', body: form,
      onClose: () => resolve(guardado),
      footer: (ctx) => [h('button.btn.btn--secondary', { type: 'button', onclick: () => ctx.close() }, 'Cancelar'), h('button.btn.btn--primary', { type: 'button', onclick: async (e) => {
        const data = formData(form);
        if (data.web_visible && !data.web_category) { showErrors(form, { details: { web_category: 'Elige en qué sección de la página va.' } }); return; }
        setLoading(e.target.closest('button'), true);
        try {
          await api.patch(`/products/${p.id}`, { web_visible: data.web_visible, web_category: data.web_category, web_name: data.web_name, web_description: data.web_description });
          toast(data.web_visible ? 'Se ve en la página al recargarla.' : 'No aparece en la página.', { title: `“${data.web_name || p.name}” guardado` });
          guardado = true; onDone?.(); ctx.close();
        } catch (err) { showErrors(form, err); toast.error(friendlyError(err)); setLoading(e.target.closest('button'), false); }
      } }, icon('check'), 'Guardar')],
    });
  });
}

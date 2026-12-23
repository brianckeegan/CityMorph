// One theme for every deck: the app's deep indigo on warm paper, Inter, 16:9. Body text is 22 pt or larger: each slide takes the
// largest size, up to its cap, at which its content fits.

#let accent = rgb("#33257a")
#let accent-soft = rgb("#ebe8f5")
#let ink = rgb("#1f2328")
#let ink-2 = rgb("#4b5259")
#let line-color = rgb("#d9d5cb")
#let paper = rgb("#fcfbf8")
#let muted = rgb("#8d8a83")

#let deck(title: "", footer-text: "", body) = {
  set document(title: title, date: none)
  set page(width: 960pt, height: 540pt, fill: paper, margin: (x: 48pt, top: 34pt, bottom: 46pt),
    footer: context {
      set text(size: 11pt, fill: ink-2)
      grid(columns: (1fr, auto), footer-text, counter(page).display("1"))
    }, footer-descent: 16pt)
  set text(font: "Inter", size: 22pt, fill: ink, lang: "en", region: "US")
  set par(leading: 0.62em, spacing: 0.95em, justify: false)
  set list(marker: text(fill: accent)[•], spacing: 0.95em, indent: 2pt, body-indent: 10pt)
  set enum(spacing: 0.95em, numbering: n => text(fill: accent, weight: 600)[#n.])
  set table(stroke: (x, y) => (bottom: if y == 0 { 1.2pt + accent } else { 0.5pt + line-color }),
    inset: (x: 0.5em, y: 0.5em))
  show table: set text(size: 0.87em, number-width: "tabular")
  show table.cell.where(y: 0): set text(weight: 600, fill: accent)
  show link: set text(fill: accent)
  show heading.where(level: 2): it => block(below: 0pt, width: 100%,
    text(size: 28pt, weight: 650, fill: accent, hyphenate: false, it.body))
  body
}

// The first slide of a deck.
#let title-slide(title, subtitle, note) = {
  set page(fill: accent, footer: none)
  set text(fill: white)
  show heading.where(level: 1): it => text(size: 42pt, weight: 700, hyphenate: false, it.body)
  v(1fr)
  block(width: 100%, heading(level: 1, title))
  v(8pt)
  block(width: 75%, text(size: 24pt, subtitle))
  v(1fr)
  block(width: 85%, text(size: 18pt, fill: rgb("#e3defa"), note))
}

// Every other slide. A body taller than the room left under the title stops the build.
#let slide(number, title, cap, body, foot) = {
  pagebreak(weak: true)
  heading(level: 2, title)
  v(32pt, weak: false)
  block(width: 100%, height: 1fr, breakable: false, layout(size => {
    let at(s) = { set text(size: s); body }
    let height(s) = measure(at(s), width: size.width).height
    let chosen = range(int(cap), 21, step: -1).map(s => s * 1pt).find(s => height(s) <= size.height - 12pt)
    let chosen = if chosen == none { 22pt } else { chosen }
    let h = height(chosen)
    assert(h <= size.height + 0.5pt,
      message: "slide " + str(number) + " overflows by " + str(calc.round((h - size.height).pt())) + " pt")
    at(chosen)
  }))
  // The sources, under the room the body was fitted to.
  if foot != none { block(above: 14pt, width: 100%, text(size: 13pt, fill: ink-2, foot)) }
}

#let divider(number, title, body) = {
  pagebreak(weak: true)
  v(1fr)
  heading(level: 2, title)
  v(20pt, weak: false)
  body
  v(1.4fr)
}

#let equation(alt, body) = layout(size => {
  let eq = { set text(size: 22pt); math.equation(block: true, alt: alt, body) }
  assert(measure(eq).width <= size.width + 0.5pt, message: "an equation is wider than its slide: " + alt)
  eq
})

// Horizontal bars, one hue, every value written at the bar end. `rows` is (label, value, text, muted).
#let bars(alt, rows, max-value: none) = {
  let top = if max-value == none { calc.max(..rows.map(r => r.at(1))) } else { max-value }
  figure(alt: alt, kind: "chart", supplement: none, numbering: none, {
    set align(left)
    set text(size: 0.92em)
    grid(columns: (auto, 1fr), column-gutter: 0.7em, row-gutter: 0.8em, align: horizon,
      ..rows.map(r => (
        r.at(0),
        layout(size => {
          let w = if top > 0 { (size.width - 4.6em.to-absolute()) * (r.at(1) / top) } else { 0pt }
          stack(dir: ltr, spacing: 8pt,
            box(width: w, height: 1.5em, fill: if r.at(3) { muted } else { accent },
              radius: (right: 4pt)),
            box(height: 1.5em, align(horizon, r.at(2))))
        }),
      )).flatten())
  })
}

// A few large figures, each with a short caption.
#let stats(items) = grid(columns: (1fr,) * items.len(), column-gutter: 28pt,
  ..items.map(i => stack(spacing: 20pt,
    text(size: 60pt, weight: 700, fill: accent, i.at(0)),
    text(size: 22pt, fill: ink-2, i.at(1)))))

// An arrow along `points`; the head is at the last one.
#let arrow(points, color: ink-2) = {
  for (a, b) in points.zip(points.slice(1)) { place(top + left, line(start: a, end: b, stroke: 1.1pt + color)) }
  let (a, b) = points.slice(-2)
  let turn = calc.atan2((b.at(0) - a.at(0)).pt(), (b.at(1) - a.at(1)).pt())
  let tip(d) = (b.at(0) - 7pt * calc.cos(turn + d), b.at(1) - 7pt * calc.sin(turn + d))
  place(top + left, polygon(fill: color, b, tip(24deg), tip(-24deg)))
}

// The dependency graph: `boxes` are (label, column, row from the middle), `links` lists of (column, row).
#let graph(alt, cols, rows, boxes, links) = figure(alt: alt, kind: "chart", supplement: none, numbering: none, layout(size => {
  set align(left)
  let step = size.width / cols
  let (w, h, gap) = (step - 17pt, 54pt, calc.min(66pt, 305pt / rows))
  let y(r) = gap * rows / 2 + r * gap
  block(width: 100%, height: gap * rows, {
    for l in links {
      let last = l.len() - 1
      let points = ()
      for (i, p) in l.enumerate() {
        if i > 0 { points.push((step * p.at(0), y(p.at(1)))) }
        if i < last { points.push((step * p.at(0) + w, y(p.at(1)))) }
      }
      arrow(points)
    }
    for (label, c, r) in boxes {
      place(top + left, dx: step * c, dy: y(r) - h / 2, box(width: w, height: h, radius: 5pt, fill: accent-soft, stroke: 0.8pt + accent, inset: 3pt,
        align(center + horizon, { set par(leading: 0.4em); text(size: 13pt, weight: 500, hyphenate: false, label) })))
    }
  })
}))

// A second question under a yes, with its two answers.
#let sub-ask(question, yes, no) = {
  text(size: 13pt, fill: ink-2, question)
  linebreak()
  [yes: *#yes* #h(8pt) no: *#no*]
}

// A decision tree whose first fitting test decides: questions down the left, where a yes leads on the right.
#let tree(alt, steps, last) = figure(alt: alt, kind: "chart", supplement: none, numbering: none, {
  set align(left)
  set text(size: 14.5pt)
  set par(leading: 0.45em)
  let ask(body) = box(width: 100%, inset: (x: 9pt, y: 5pt), radius: 5pt, fill: accent-soft, stroke: 0.8pt + accent, body)
  let end(body) = box(width: 100%, inset: (x: 9pt, y: 5pt), radius: 12pt, fill: white, stroke: 0.8pt + ink-2, body)
  let say(body) = text(size: 13pt, fill: ink-2, body)
  grid(columns: (1.5fr, 46pt, 1fr), align: horizon, row-gutter: 0pt,
    ..steps.map(((q, a)) => (ask(q), align(center, say[yes →]), end(a), pad(left: 16pt, y: 4pt, say[no ↓]), [], [])).flatten(),
    end(strong(last)), [], [])
})

// Steps in rows of three, read left to right.
#let flow(alt, items) = figure(alt: alt, kind: "chart", supplement: none, numbering: none, {
  set align(left)
  let card(i, item) = box(width: 100%, height: 140pt, inset: 14pt, radius: 8pt, fill: accent-soft, layout(size => {
    let body = stack(spacing: 14pt, text(size: 24pt, weight: 650, fill: accent, [#(i + 1). #item.at(0)]), text(size: 20pt, item.at(1)))
    assert(measure(body, width: size.width).height <= size.height, message: "a step's text is too long for its card: " + item.at(0))
    body
  }))
  let cells = ()
  for (i, item) in items.enumerate() {
    cells.push(card(i, item))
    if calc.rem(i, 3) < 2 { cells.push(align(center + horizon, if i + 1 < items.len() { text(size: 26pt, fill: accent)[→] })) }
  }
  grid(columns: (1fr, 34pt, 1fr, 34pt, 1fr), row-gutter: 20pt, ..cells)
})

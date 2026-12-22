// One theme for every deck: the app's deep indigo on warm paper, Inter, 16:9, 20 pt body.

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
  set list(marker: text(fill: accent)[•], spacing: 0.8em, indent: 2pt, body-indent: 10pt)
  set enum(spacing: 0.8em, numbering: n => text(fill: accent, weight: 600)[#n.])
  set table(stroke: (x, y) => (bottom: if y == 0 { 1.2pt + accent } else { 0.5pt + line-color }),
    inset: (x: 10pt, y: 8pt))
  show table: set text(size: 19pt, number-width: "tabular")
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
#let slide(number, title, body) = {
  pagebreak(weak: true)
  heading(level: 2, title)
  v(26pt, weak: false)
  block(width: 100%, height: 1fr, breakable: false, layout(size => {
    let h = measure(body, width: size.width).height
    assert(h <= size.height + 0.5pt,
      message: "slide " + str(number) + " overflows by " + str(calc.round((h - size.height).pt())) + " pt")
    body
  }))
}

#let divider(number, title, body) = {
  pagebreak(weak: true)
  v(1fr)
  heading(level: 2, title)
  v(20pt, weak: false)
  body
  v(1.4fr)
}

// The source line sits at the foot of its slide.
#let source(body) = {
  v(1fr)
  block(above: 12pt, text(size: 13pt, fill: ink-2, body))
}

#let equation(alt, body) = layout(size => {
  let eq = math.equation(block: true, alt: alt, body)
  assert(measure(eq).width <= size.width + 0.5pt, message: "an equation is wider than its slide: " + alt)
  eq
})

// Horizontal bars, one hue, every value written at the bar end. `rows` is (label, value, text, muted).
#let bars(alt, rows, max-value: none) = {
  let top = if max-value == none { calc.max(..rows.map(r => r.at(1))) } else { max-value }
  figure(alt: alt, kind: "chart", supplement: none, numbering: none, {
    set align(left)
    set text(size: 20pt)
    grid(columns: (auto, 1fr), column-gutter: 12pt, row-gutter: 12pt, align: horizon,
      ..rows.map(r => (
        r.at(0),
        layout(size => {
          let w = if top > 0 { (size.width - 92pt) * (r.at(1) / top) } else { 0pt }
          stack(dir: ltr, spacing: 8pt,
            box(width: w, height: 22pt, fill: if r.at(3) { muted } else { accent },
              radius: (right: 4pt)),
            box(height: 22pt, align(horizon, r.at(2))))
        }),
      )).flatten())
  })
}

// A few large figures, each with a short caption.
#let stats(items) = grid(columns: (1fr,) * items.len(), column-gutter: 28pt,
  ..items.map(i => stack(spacing: 12pt,
    text(size: 52pt, weight: 700, fill: accent, i.at(0)),
    text(size: 20pt, fill: ink-2, i.at(1)))))

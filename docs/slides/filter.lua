-- Pandoc filter for the slide decks: images, columns, tables, equations and source lines become
-- Typst calls from theme.typ. Run by build.py with `-t typst`.

local function raw(s) return pandoc.RawBlock('typst', s) end

local function quoted(s)
  return '"' .. s:gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('\n', ' ') .. '"'
end

local function typst_of(blocks)
  return (pandoc.write(pandoc.Pandoc(blocks), 'typst'):gsub('%s+$', ''))
end

function Image(el)
  local alt = pandoc.utils.stringify(el.caption)
  if alt == '' then error('image without alt text: ' .. el.src) end
  local args = { quoted('/' .. el.src:gsub('^%.%./', '')), 'alt: ' .. quoted(alt) }
  for _, k in ipairs({ 'width', 'height' }) do
    if el.attributes[k] then args[#args + 1] = k .. ': ' .. el.attributes[k] end
  end
  return pandoc.RawInline('typst', '#image(' .. table.concat(args, ', ') .. ')')
end

function Table(el)
  local t = pandoc.utils.to_simple_table(el)
  local aligns = { AlignRight = 'right', AlignCenter = 'center', AlignLeft = 'left', AlignDefault = 'left' }
  local al, cols = {}, {}
  for i, a in ipairs(t.aligns) do
    al[i] = aligns[a]
  end
  -- One column takes the spare width: a later column of running text if there is one, else the labels.
  local wide = 1
  for i = 2, #al do
    if al[i] == 'left' then wide = i; break end
  end
  for i = 1, #al do cols[i] = i == wide and '1fr' or 'auto' end
  local function cell(blocks) return '[' .. typst_of(blocks) .. ']' end
  local head = {}
  for i, c in ipairs(t.headers) do head[i] = cell(c) end
  local out = { '#table(columns: (' .. table.concat(cols, ', ') .. ',), align: (' .. table.concat(al, ', ') .. ',),',
    '  table.header(' .. table.concat(head, ', ') .. '),' }
  for _, row in ipairs(t.rows) do
    local r = {}
    for i, c in ipairs(row) do r[i] = cell(c) end
    out[#out + 1] = '  ' .. table.concat(r, ', ') .. ','
  end
  out[#out + 1] = ')'
  return raw(table.concat(out, '\n'))
end

function Div(el)
  if el.classes:includes('columns') then
    local widths, out = {}, {}
    for _, col in ipairs(el.content) do
      if col.t == 'Div' and col.classes:includes('column') then
        local w = (col.attributes.width or '50%'):gsub('%%', '')
        widths[#widths + 1] = w .. 'fr'
        out[#out + 1] = raw('[')
        for _, b in ipairs(col.content) do out[#out + 1] = b end
        out[#out + 1] = raw('],')
      end
    end
    table.insert(out, 1, raw('#grid(columns: (' .. table.concat(widths, ', ') .. ',), column-gutter: 28pt,'))
    out[#out + 1] = raw(')')
    return out
  end
  if el.classes:includes('source') then
    local out = { raw('#source[') }
    for _, b in ipairs(el.content) do out[#out + 1] = b end
    out[#out + 1] = raw(']')
    return out
  end
  if el.classes:includes('equation') then
    local alt = el.attributes.alt or ''
    if alt == '' then error('equation without alt text') end
    local out = {}
    el:walk({ Math = function(m)
      local s = pandoc.write(pandoc.Pandoc({ pandoc.Para({ m }) }), 'typst'):gsub('%s+$', '')
      local body = s:match('^%$(.*)%$$')
      if not body then error('pandoc could not convert this equation: ' .. m.text) end
      out[#out + 1] = raw('#equation(' .. quoted(alt) .. ', $' .. body .. '$)')
    end })
    return out
  end
end

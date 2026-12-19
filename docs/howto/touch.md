# Use touch gestures

On a phone or tablet the map answers to these gestures:

| Gesture | What it does |
|---|---|
| One finger, drag | Pan the map |
| Two fingers, spread or pinch | Zoom toward the point between your fingers |
| Two fingers, twist | Turn the map (change the heading) around the point between your fingers |
| Two fingers, drag up or down together | Tilt the view: dragging up tilts toward the horizon, down toward straight-down |
| Tap a spot | Show the inspector card for that spot |

How a gesture is read (`web/src/scene/gestures.ts`):

- A gesture decides what it is once your fingers have moved a little: about 10 px for a pinch, 6 degrees for a twist,
  and 10 px of vertical travel for a tilt.
- Pinch and twist lock separately and can combine, as in other map apps. Either one also lets the midpoint pan the map.
- Tilt locks only while neither pinch nor twist has, and once it has, pinch and twist are ignored, so a vertical drag
  never zooms or turns the view by accident. Tilt moves 0.3 degrees per pixel.
- Fingers closer than about 40 px give no reliable angle, so there is no twist.

Other things that help on a small screen:

- On a narrow screen the metrics and the legend start minimized; the **Hide** button hides all panels at once.
- Tap the **i** buttons for explanations (hover does not exist on touch), and tap away to close one.
- The guided tour's callout is a sheet at the edge of the screen instead of a box beside the element.
- The View panel has rotate, north, Plan view and Reset buttons if a gesture goes astray.

With a mouse: drag to pan, scroll to zoom, right-drag to rotate.

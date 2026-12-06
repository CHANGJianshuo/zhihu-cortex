import { FiberDrawing, type FiberMessage } from './fibers'

let drawing: FiberDrawing
self.onmessage = ({ data }: MessageEvent<FiberMessage>) => {
  if ('canvas' in data)
    drawing = new FiberDrawing(data.canvas, data.fibers, data.regions)
  else drawing.draw(data)
  self.postMessage(null)
}

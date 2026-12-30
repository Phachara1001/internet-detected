package main

import (
	"bytes"
	"encoding/binary"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
)

func main() {
	inputPath := flag.String("input", "", "Path to side-by-side 2-icon image (PNG)")
	outDir := flag.String("outdir", "assets/icons", "Output directory for master/agent PNG and ICO")
	flag.Parse()

	if *inputPath == "" {
		fmt.Fprintln(os.Stderr, "error: -input is required")
		os.Exit(1)
	}

	f, err := os.Open(*inputPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error opening input: %v\n", err)
		os.Exit(1)
	}
	defer f.Close()

	src, _, err := image.Decode(f)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error decoding input: %v\n", err)
		os.Exit(1)
	}

	if err := os.MkdirAll(*outDir, 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "error creating outdir: %v\n", err)
		os.Exit(1)
	}

	bounds := src.Bounds()
	midX := bounds.Min.X + bounds.Dx()/2

	leftRect := image.Rect(bounds.Min.X, bounds.Min.Y, midX, bounds.Max.Y)
	rightRect := image.Rect(midX, bounds.Min.Y, bounds.Max.X, bounds.Max.Y)

	jobs := []struct {
		name string
		rect image.Rectangle
	}{
		{"master", leftRect},
		{"agent", rightRect},
	}

	icoSizes := []int{16, 24, 32, 48, 64, 128, 256}

	for _, job := range jobs {
		cropped := cropAndRemoveOuterWhite(src, job.rect)
		png512 := resizeBilinearArea(cropped, 512, 512)

		pngPath := filepath.Join(*outDir, job.name+".png")
		if err := savePNG(pngPath, png512); err != nil {
			fmt.Fprintf(os.Stderr, "error saving %s: %v\n", pngPath, err)
			os.Exit(1)
		}

		icoPath := filepath.Join(*outDir, job.name+".ico")
		if err := saveICO(icoPath, cropped, icoSizes); err != nil {
			fmt.Fprintf(os.Stderr, "error saving %s: %v\n", icoPath, err)
			os.Exit(1)
		}

		fmt.Printf("[OK] Generated %s and %s (source crop: %dx%d)\n",
			pngPath, icoPath, cropped.Bounds().Dx(), cropped.Bounds().Dy())
	}
}

func isNearWhite(r, g, b uint8, thresh uint8) bool {
	return r >= thresh && g >= thresh && b >= thresh
}

func cropAndRemoveOuterWhite(src image.Image, rect image.Rectangle) *image.NRGBA {
	w := rect.Dx()
	h := rect.Dy()

	// Copy region to NRGBA
	buf := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			buf.Set(x, y, color.NRGBAModel.Convert(src.At(rect.Min.X+x, rect.Min.Y+y)))
		}
	}

	// BFS flood-fill from all 4 outer edges to mark exterior white background
	exterior := make([]bool, w*h)
	type pt struct{ x, y int }
	queue := make([]pt, 0, w*2+h*2)

	tryPush := func(x, y int) {
		if x < 0 || y < 0 || x >= w || y >= h {
			return
		}
		idx := y*w + x
		if exterior[idx] {
			return
		}
		c := buf.NRGBAAt(x, y)
		if isNearWhite(c.R, c.G, c.B, 232) {
			exterior[idx] = true
			queue = append(queue, pt{x, y})
		}
	}

	for x := 0; x < w; x++ {
		tryPush(x, 0)
		tryPush(x, h-1)
	}
	for y := 0; y < h; y++ {
		tryPush(0, y)
		tryPush(w-1, y)
	}

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		tryPush(cur.x-1, cur.y)
		tryPush(cur.x+1, cur.y)
		tryPush(cur.x, cur.y-1)
		tryPush(cur.x, cur.y+1)
	}

	// Zero alpha on exterior pixels and soften 2px anti-aliased fringe around squircle edge
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			idx := y*w + x
			if exterior[idx] {
				c := buf.NRGBAAt(x, y)
				c.A = 0
				buf.SetNRGBA(x, y, c)
			}
		}
	}

	// Smooth 2px border transition against white halo
	for pass := 0; pass < 2; pass++ {
		updates := make([]struct {
			x, y int
			c    color.NRGBA
		}, 0, 4096)

		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				c := buf.NRGBAAt(x, y)
				if c.A == 0 {
					continue
				}
				touchesTransparent := false
				for dy := -1; dy <= 1; dy++ {
					for dx := -1; dx <= 1; dx++ {
						if dx == 0 && dy == 0 {
							continue
						}
						nx, ny := x+dx, y+dy
						if nx < 0 || ny < 0 || nx >= w || ny >= h || buf.NRGBAAt(nx, ny).A == 0 {
							touchesTransparent = true
							break
						}
					}
					if touchesTransparent {
						break
					}
				}
				if !touchesTransparent {
					continue
				}
				// Use max/min luminance to fade bright white-blended fringe cleanly
				lum := 0.299*float64(c.R) + 0.587*float64(c.G) + 0.114*float64(c.B)
				if lum > 95 {
					t := (lum - 95.0) / (250.0 - 95.0)
					if t > 1 {
						t = 1
					}
					newA := uint8(math.Round(float64(c.A) * (1.0 - t)))
					// Un-premultiply color slightly from white background for darker clean edge
					alphaF := float64(newA) / 255.0
					if alphaF > 0.05 {
						r := (float64(c.R) - 255.0*(1.0-alphaF)) / alphaF
						g := (float64(c.G) - 255.0*(1.0-alphaF)) / alphaF
						b := (float64(c.B) - 255.0*(1.0-alphaF)) / alphaF
						c.R = clampByte(r)
						c.G = clampByte(g)
						c.B = clampByte(b)
					}
					c.A = newA
					updates = append(updates, struct {
						x, y int
						c    color.NRGBA
					}{x, y, c})
				}
			}
		}
		for _, u := range updates {
			buf.SetNRGBA(u.x, u.y, u.c)
		}
	}

	// Tight bounding box of opaque/semi-opaque pixels
	minX, minY, maxX, maxY := w, h, -1, -1
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if buf.NRGBAAt(x, y).A > 8 {
				if x < minX {
					minX = x
				}
				if y < minY {
					minY = y
				}
				if x > maxX {
					maxX = x
				}
				if y > maxY {
					maxY = y
				}
			}
		}
	}
	if maxX < minX || maxY < minY {
		return buf
	}

	cropW := maxX - minX + 1
	cropH := maxY - minY + 1
	side := cropW
	if cropH > side {
		side = cropH
	}
	// Add subtle 3% square padding so icon looks balanced in Windows Explorer & Taskbar
	pad := int(math.Round(float64(side) * 0.03))
	canvasSize := side + pad*2

	out := image.NewNRGBA(image.Rect(0, 0, canvasSize, canvasSize))
	offsetX := (canvasSize - cropW) / 2
	offsetY := (canvasSize - cropH) / 2

	for y := 0; y < cropH; y++ {
		for x := 0; x < cropW; x++ {
			out.SetNRGBA(offsetX+x, offsetY+y, buf.NRGBAAt(minX+x, minY+y))
		}
	}
	return out
}

func clampByte(v float64) uint8 {
	if v < 0 {
		return 0
	}
	if v > 255 {
		return 255
	}
	return uint8(math.Round(v))
}

// High-quality premultiplied alpha box/area downsampler.
func resizeBilinearArea(src *image.NRGBA, dstW, dstH int) *image.NRGBA {
	sb := src.Bounds()
	srcW := sb.Dx()
	srcH := sb.Dy()
	dst := image.NewNRGBA(image.Rect(0, 0, dstW, dstH))

	scaleX := float64(srcW) / float64(dstW)
	scaleY := float64(srcH) / float64(dstH)

	for dy := 0; dy < dstH; dy++ {
		sy0 := float64(dy) * scaleY
		sy1 := float64(dy+1) * scaleY
		yStart := int(math.Floor(sy0))
		yEnd := int(math.Ceil(sy1))
		if yEnd > srcH {
			yEnd = srcH
		}

		for dx := 0; dx < dstW; dx++ {
			sx0 := float64(dx) * scaleX
			sx1 := float64(dx+1) * scaleX
			xStart := int(math.Floor(sx0))
			xEnd := int(math.Ceil(sx1))
			if xEnd > srcW {
				xEnd = srcW
			}

			var sumR, sumG, sumB, sumA, totalW float64
			for sy := yStart; sy < yEnd; sy++ {
				wy := math.Min(sy1, float64(sy+1)) - math.Max(sy0, float64(sy))
				if wy <= 0 {
					continue
				}
				for sx := xStart; sx < xEnd; sx++ {
					wx := math.Min(sx1, float64(sx+1)) - math.Max(sx0, float64(sx))
					if wx <= 0 {
						continue
					}
					w := wx * wy
					c := src.NRGBAAt(sx, sy)
					af := float64(c.A) / 255.0
					sumR += float64(c.R) * af * w
					sumG += float64(c.G) * af * w
					sumB += float64(c.B) * af * w
					sumA += af * w
					totalW += w
				}
			}

			if totalW == 0 || sumA == 0 {
				continue
			}
			avgA := sumA / totalW
			dst.SetNRGBA(dx, dy, color.NRGBA{
				R: clampByte(sumR / sumA),
				G: clampByte(sumG / sumA),
				B: clampByte(sumB / sumA),
				A: clampByte(avgA * 255.0),
			})
		}
	}
	return dst
}

func savePNG(path string, img image.Image) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	enc := png.Encoder{CompressionLevel: png.BestCompression}
	return enc.Encode(f, img)
}

func saveICO(path string, src *image.NRGBA, sizes []int) error {
	blobs := make([][]byte, len(sizes))
	for i, sz := range sizes {
		resized := resizeBilinearArea(src, sz, sz)
		var buf bytes.Buffer
		enc := png.Encoder{CompressionLevel: png.BestCompression}
		if err := enc.Encode(&buf, resized); err != nil {
			return err
		}
		blobs[i] = buf.Bytes()
	}

	var out bytes.Buffer
	// ICONDIR header (6 bytes)
	_ = binary.Write(&out, binary.LittleEndian, uint16(0))          // reserved
	_ = binary.Write(&out, binary.LittleEndian, uint16(1))          // type = ICO
	_ = binary.Write(&out, binary.LittleEndian, uint16(len(sizes))) // count

	offset := uint32(6 + 16*len(sizes))
	for i, sz := range sizes {
		dim := uint8(sz)
		if sz >= 256 {
			dim = 0 // 0 means 256 in ICO format
		}
		out.WriteByte(dim)                                                 // width
		out.WriteByte(dim)                                                 // height
		out.WriteByte(0)                                                   // color palette
		out.WriteByte(0)                                                   // reserved
		_ = binary.Write(&out, binary.LittleEndian, uint16(1))             // planes
		_ = binary.Write(&out, binary.LittleEndian, uint16(32))            // bpp
		_ = binary.Write(&out, binary.LittleEndian, uint32(len(blobs[i]))) // bytes in res
		_ = binary.Write(&out, binary.LittleEndian, offset)                // image offset
		offset += uint32(len(blobs[i]))
	}

	for _, blob := range blobs {
		out.Write(blob)
	}
	return os.WriteFile(path, out.Bytes(), 0o644)
}

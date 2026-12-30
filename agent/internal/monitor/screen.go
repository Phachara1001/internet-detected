package monitor

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/jpeg"

	"github.com/kbinani/screenshot"
)

func CaptureScreenJPEG(maxWidth int, quality int) (string, int, int, error) {
	n := screenshot.NumActiveDisplays()
	if n <= 0 {
		return "", 0, 0, errors.New("no active display detected")
	}

	bounds := screenshot.GetDisplayBounds(0)
	img, err := screenshot.CaptureRect(bounds)
	if err != nil {
		return "", 0, 0, err
	}

	var finalImg image.Image = img
	width := bounds.Dx()
	height := bounds.Dy()

	if maxWidth > 0 && width > maxWidth {
		newHeight := (height * maxWidth) / width
		if newHeight < 1 {
			newHeight = 1
		}
		finalImg = downscaleNearestRGBA(img, maxWidth, newHeight)
		width = maxWidth
		height = newHeight
	}

	if quality < 10 || quality > 95 {
		quality = 55
	}

	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, finalImg, &jpeg.Options{Quality: quality}); err != nil {
		return "", 0, 0, err
	}

	return base64.StdEncoding.EncodeToString(buf.Bytes()), width, height, nil
}

// Fast pure-Go RGBA downscaler (zero external imaging dependencies).
func downscaleNearestRGBA(src *image.RGBA, dstW, dstH int) *image.RGBA {
	srcBounds := src.Bounds()
	srcW := srcBounds.Dx()
	srcH := srcBounds.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))

	for y := 0; y < dstH; y++ {
		sy := (y * srcH) / dstH
		srcRow := (sy)*src.Stride
		dstRow := y * dst.Stride
		for x := 0; x < dstW; x++ {
			sx := (x * srcW) / dstW
			sIdx := srcRow + sx*4
			dIdx := dstRow + x*4
			dst.Pix[dIdx] = src.Pix[sIdx]
			dst.Pix[dIdx+1] = src.Pix[sIdx+1]
			dst.Pix[dIdx+2] = src.Pix[sIdx+2]
			dst.Pix[dIdx+3] = 255
		}
	}
	return dst
}

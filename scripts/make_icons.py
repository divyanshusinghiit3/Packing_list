import os
import base64
from PIL import Image, ImageFilter
import numpy as np
from scipy.ndimage import binary_dilation

src_path = r'C:\Users\shiva\.gemini\antigravity-ide\brain\6fd28e2c-63a3-4f72-8344-697d4f1999ba\.user_uploaded\media_1792046855392.png'
im = Image.open(src_path).convert('RGBA').crop((3, 6, 609, 614))
arr = np.array(im, dtype=np.float32)

# Background in corners: either near-black or near-white or greyscale
is_bg = ((arr[:, :, 0] < 35) & (arr[:, :, 1] < 35) & (arr[:, :, 2] < 35)) | \
        ((arr[:, :, 0] > 200) & (arr[:, :, 1] > 200) & (arr[:, :, 2] > 200)) | \
        ((np.abs(arr[:, :, 0] - arr[:, :, 2]) < 15) & (arr[:, :, 1] > 180))

# Connected only from the 4 corners
seed = np.zeros(is_bg.shape, dtype=bool)
seed[0:3, 0:3] = True
seed[0:3, -3:] = True
seed[-3:, 0:3] = True
seed[-3:, -3:] = True

bg_mask = seed & is_bg
for _ in range(300):
    new_bg = binary_dilation(bg_mask) & is_bg
    if np.array_equal(new_bg, bg_mask):
        break
    bg_mask = new_bg

alpha = (~bg_mask).astype(np.uint8) * 255
alpha_img = Image.fromarray(alpha, mode='L')
alpha_img = alpha_img.filter(ImageFilter.GaussianBlur(radius=0.75))
im.putalpha(alpha_img)

# Center onto a square canvas
w, h = im.size
size = max(w, h)
square = Image.new('RGBA', (size, size), (0, 0, 0, 0))
offset_x = (size - w) // 2
offset_y = (size - h) // 2
square.paste(im, (offset_x, offset_y))

os.makedirs('public', exist_ok=True)

# Generate high quality PNG icons
square.resize((512, 512), Image.Resampling.LANCZOS).save(r'public/icon-512.png')
square.resize((192, 192), Image.Resampling.LANCZOS).save(r'public/icon-192.png')
square.resize((180, 180), Image.Resampling.LANCZOS).save(r'public/apple-touch-icon.png')
square.resize((64, 64), Image.Resampling.LANCZOS).save(r'public/favicon.png')

# Save multi-res Windows ICO files
ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
square.save(r'icon.ico', format='ICO', sizes=ico_sizes)
square.save(r'public/icon.ico', format='ICO', sizes=ico_sizes)
square.save(r'public/favicon.ico', format='ICO', sizes=ico_sizes)

# Generate SVG embedding the 512px icon
with open(r'public/icon-512.png', 'rb') as f:
    b64 = base64.b64encode(f.read()).decode('utf-8')

svg_content = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <image width="512" height="512" href="data:image/png;base64,{b64}" />
</svg>
'''
with open(r'public/favicon.svg', 'w', encoding='utf-8') as f:
    f.write(svg_content)

print('All icons generated successfully with perfect transparent corners!')

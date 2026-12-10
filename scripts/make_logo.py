import base64

with open(r'c:/Users/shiva/OneDrive/Desktop/Pack/public/logo.png', 'rb') as f:
    b64 = base64.b64encode(f.read()).decode('utf-8')

svg_content = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 38" width="300" height="38">
  <image width="300" height="38" href="data:image/png;base64,{b64}" />
</svg>
'''

with open(r'c:/Users/shiva/OneDrive/Desktop/Pack/public/logo.svg', 'w', encoding='utf-8') as f:
    f.write(svg_content)

print("Created logo.svg successfully")

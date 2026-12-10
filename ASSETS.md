# 시각 재료와 글꼴

## 재료 이미지

이 작품의 나무·한지·도구 이미지는 생성형 이미지 도구로 제작한 맞춤 재료입니다. 실제 유물이나 박물관 소장품을 촬영한 사진으로 제공하는 자료가 아닙니다. 오래된 한국 서예 작업대를 표현하도록 시점, 재료의 닳음, 광원 방향, 도구의 크기를 맞추고 웹사이트에 통합했습니다.

배포용 재료는 `assets/`의 WebP 파일이며, 제작 원본은 별도로 보관한 제작용 원본에 보관합니다. 원본과 별도로 배포용 크기·형식·용량을 조정했습니다.

| 배포 파일 | 표현과 사용 위치 |
| --- | --- |
| `assets/desk-wood.webp` | 오래된 짙은 목재의 가는 수평 나뭇결과 사용 흔적. 책상 전체 배경입니다. |
| `assets/hanji-fine.webp` | 얇은 한지의 미세한 섬유와 아이보리색 표면. 그림판의 실제 종이 레이어와 안내 쪽지에 사용하며 PNG 저장에도 포함합니다. |
| `assets/inkstone.webp` | 위에서 내려다본 마른 검은 벼루. 물과 먹물, 파문은 코드로 별도 그립니다. |
| `assets/inkstick.webp` | 닳은 모서리와 금색 글자가 있는 먹봉. 책상 위 도구와 먹을 가는 동작에 같은 재료를 사용합니다. |
| `assets/water-dropper.webp` | 옅은 회녹색 유약의 작은 청자 연적. 물을 놓는 조작 도구입니다. |
| `assets/brush.webp` | 오래된 대나무 손잡이와 자연스러운 붓털. 책상 위에서는 전체 이미지를 사용하고, 움직이는 붓에서는 재료 이미지의 털 결을 구간별로 변형합니다. 탄성 털 묶음·잔털·먹 착색을 덧그려 접촉 상태와 연결합니다. |
| `cover.jpg` | 한지에 쓴 ‘먹’, 작은 ‘서준’ 낙관, 벼루와 붓을 담은 전용 홍보 표지. 작품 화면의 단순 캡처가 아닌 별도 구성 이미지입니다. |

초기 재료를 다듬는 과정에서 한지는 큰 섬유와 주름의 대비를 줄여 얇은 종이에 가까운 표면으로 수정했습니다. 벼루와 도구는 투명 배경으로 제작해 실제 상태 변화와 그림자를 화면에서 연결했습니다.

`favicon.svg`는 작품을 식별하는 코드 기반 벡터 아이콘입니다. 물결, 먹 번짐, 붓털과 소리에는 별도 사진·음원 다운로드가 필요하지 않습니다.

## 글꼴

### StudioSerif

`studio-serif.woff`는 Noto Serif CJK에서 필요한 글자를 추린 배포용 서브셋입니다. 한국어 안내와 낙관 등에 사용합니다.

- 원본 프로젝트: [Noto CJK](https://github.com/notofonts/noto-cjk)
- 배포에 포함한 고지와 라이선스: [FONT-LICENSE.txt](FONT-LICENSE.txt)
- 원본 글꼴 라이선스: SIL Open Font License 1.1

### MukHand

`muk-hand.woff`는 Nanum Brush Script의 배포용 서브셋이며, 변경된 글꼴 이름을 **MukHand**로 지정했습니다. 처음 조작을 안내하는 한지 쪽지에 사용합니다.

- 원본 배포: [Google Fonts의 Nanum Brush Script](https://github.com/google/fonts/tree/main/ofl/nanumbrushscript)
- 원본 파일: [NanumBrushScript-Regular.ttf](https://github.com/google/fonts/blob/main/ofl/nanumbrushscript/NanumBrushScript-Regular.ttf)
- 원본 라이선스: [OFL.txt](https://github.com/google/fonts/blob/main/ofl/nanumbrushscript/OFL.txt)
- 배포에 포함한 고지와 라이선스: [HAND-FONT-LICENSE.txt](HAND-FONT-LICENSE.txt)
- 원본 저작권 고지: Copyright © 2010 NHN Corporation

글꼴의 라이선스 고지는 해당 글꼴에 적용합니다. 이 문서에서는 작품 코드나 맞춤 시각 재료에 별도의 재배포 라이선스를 부여하지 않습니다.

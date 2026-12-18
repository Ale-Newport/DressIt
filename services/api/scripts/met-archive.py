"""Build the CC0 Costume Institute subset from the Met's bulk CSV. No retail offers."""
import argparse
import csv
import gzip
import json
import re
import time
import urllib.request
from pathlib import Path

SOURCE = "https://media.githubusercontent.com/media/metmuseum/openaccess/master/MetObjects.csv"
PHOTOS = "https://huggingface.co/datasets/metmuseum/openaccess/resolve/main/openaccess.csv.gz"
OUT = Path(__file__).resolve().parents[1] / "data/met.jsonl"
ALIASES = {
    "Levi-Strauss and Company": "Levi's", "Tommy Hilfiger Corporation": "Tommy Hilfiger",
    "Calvin Klein, Inc.": "Calvin Klein", "Valentino S.p.A.": "Valentino",
    "Louis Vuitton Co.": "Louis Vuitton", "LOEWE": "Loewe",
    "Off-White c/o Virgil Abloh": "Off-White",
    **{"House of " + s: s for s in ("Dior", "Balenciaga", "Chanel", "Givenchy", "Balmain")},
}
# For single credits only. Never attribute a house's work to the designer's own label.
DESIGNERS = {"Adidas", "Nike", "Levi-Strauss and Company", "Ralph Lauren", "Calvin Klein",
             "Gucci", "Hermès", "Jean Paul Gaultier", "Vivienne Westwood", "Prada",
             "Giorgio Armani", "Yves Saint Laurent", "Marc Jacobs", "Michael Kors", "Stella McCartney"}
TYPES = dict(line.split("=", 1) for line in """sneakers|tennis shoes|running shoes=Zapatillas
jeans=Vaqueros
jacket=Chaqueta
coat|cutaway coat|evening coat=Abrigo
shirt=Camisa
t-shirt=Camiseta
dress|afternoon dress=Vestido
evening dress|ball gown|cocktail dress|dinner dress=Vestido de fiesta
skirt|miniskirt=Falda
shoes|evening shoes|pumps=Zapatos
boots=Botas
trousers=Pantalón
sweater=Jersey
suit|evening suit=Traje
ensemble|evening ensemble|cocktail ensemble=Conjunto
athletic ensemble=Conjunto deportivo
blouse=Blusa
jumpsuit=Mono
raincoat=Impermeable
hat=Sombrero
scarf=Bufanda
belt=Cinturón
sandals=Sandalias
necktie=Corbata
gloves=Guantes
purse|handbag=Bolso""".splitlines())
NAMES = {k: v for ks, v in TYPES.items() for k in ks.split("|")}

def extract(row):
    if row["Department"] != "Costume Institute" or not row["Object Date"]:
        return
    names = row["Artist Display Name"].split("|")
    credits = list(zip(row["Artist Role"].split("|"), names))
    brands = [n for role, n in credits if role in ("Design House", "Manufacturer", "Maker") and n]
    if not brands and len(names) == 1 and names[0] in DESIGNERS and row["Artist Role"] == "Designer":
        brands = names
    if not brands or not re.fullmatch(r"http[s]?://www.metmuseum.org/art/collection/search/\d+", row["Link Resource"]):
        return
    kind = row["Object Name"].strip()
    if not kind or re.search(r"photograph|drawing|sketch|book|print|illustration|doll|sample|magazine|fabric|pattern|poster",kind,re.I):
        return
    title = NAMES.get(kind.lower(), kind)
    if row["Title"] and row["Title"].lower() != kind.lower():
        title += " · " + row["Title"]
    return dict(id=int(row["Object ID"]), ref=row["Object Number"], brand=ALIASES.get(brands[0],brands[0]),
                title=title, date=row["Object Date"], material=row["Medium"],
                credits=row["Artist Display Name"], roles=row["Artist Role"], url=row["Link Resource"].replace("http:", "https:"))

def image(item):
    time.sleep(0.15)
    with urllib.request.urlopen(f"https://collectionapi.metmuseum.org/public/collection/v1/objects/{item['id']}",timeout=15) as response:
        detail = json.load(response)
    url = detail.get("primaryImageSmall") or ""
    if (detail["objectID"] == item["id"] and detail["isPublicDomain"] is True
            and detail["accessionNumber"] == item["ref"] and url.startswith("https://images.metmuseum.org/")):
        item["image"] = url

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("csv", type=Path)
    parser.add_argument("--download",action="store_true")
    parser.add_argument("--photo-index",type=Path,help="Met Open Access CSV.gz from Hugging Face")
    parser.add_argument("--images",action="store_true",help="Verify image rights online. Stop image lookups on 403 or 429.")
    args = parser.parse_args()
    known = {}
    if OUT.exists() and not args.images:
        known = {r["id"]:r for r in map(json.loads,OUT.open()) if "image" in r}
    if args.download:
        urllib.request.urlretrieve(SOURCE,args.csv)
        if args.photo_index:
            urllib.request.urlretrieve(PHOTOS,args.photo_index)
    csv.field_size_limit(2000000)
    if args.photo_index:
        with gzip.open(args.photo_index, "rt", encoding="utf-8-sig", newline="") as photo_file:
            for obj in csv.DictReader(photo_file):
                url = obj["primaryImageSmall"]
                if (obj["department"] == "Costume Institute" and obj["isPublicDomain"] == "true"
                        and url.startswith("https://images.metmuseum.org/") and obj["objectID"].isdigit()):
                    known[int(obj["objectID"])] = {"ref":obj["accessionNumber"],"image":url}
    items = []
    with args.csv.open(encoding="utf-8-sig",newline="") as f:
        for row in csv.DictReader(f):
            if item := extract(row):
                if row["Is Public Domain"] == "True" and item["id"] in known and known[item["id"]]["ref"] == item["ref"]:
                    item["image"] = known[item["id"]]["image"]
                if row["Is Public Domain"] == "True" and args.images:
                    for attempt in range(3):
                        try:
                            image(item)
                            break
                        except OSError as err:
                            if getattr(err,"code",0) in (403,429):
                                print("Stopped image requests:", err)
                                args.images = False
                                break
                            time.sleep(2**attempt)
                items.append(item)
    if not items or len({i["id"] for i in items}) != len(items):
        raise ValueError("Empty or duplicate Met export")
    print(len(items),sum("image" in i for i in items))
    OUT.write_text("".join(json.dumps(i,ensure_ascii=False)+"\n" for i in items))

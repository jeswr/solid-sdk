# AUTHORED-BY Claude Opus 5.6
"""Draws the demo Drive's sample files into public/samples/drive.

Run it by hand after changing a drawing (it needs reportlab, python-docx, Pillow and ffmpeg):

    python3 scripts/make-drive-samples.py

Then update the sizes in src/lib/demo-pod/story/drive.ts, which test/drive-demo-files.test.ts checks.
Everything here is fictional. The demo's dates are relative to the day it is opened, so no file
names a date.
"""
import math
import random
import subprocess
import zipfile
from pathlib import Path

from docx import Document
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4, A6
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/samples/drive"
PHOTOS = ROOT / "public/samples/photos"
W, H = A4
INK, MUTED, LINE = HexColor("#16212b"), HexColor("#5b6b78"), HexColor("#d5dde2")
SEA, DEEP, LAND = HexColor("#cfe6ec"), HexColor("#0b6175"), HexColor("#f3ead7")
CORAL, LEAF, SUN = HexColor("#e2694b"), HexColor("#3f7d4f"), HexColor("#f0b83f")


class Page:
    """A small top-down writer over a reportlab canvas."""

    def __init__(self, name, title, author, size=A4, accent=DEEP):
        self.c = canvas.Canvas(str(OUT / name), pagesize=size, invariant=1)
        self.c.setTitle(title)
        self.c.setAuthor(author)
        self.w, self.h = size
        self.m = 56 if size == A4 else 24
        self.accent, self.foot, self.n = accent, f"{author} · {title}", 1
        self.y = self.h - self.m

    def text(self, value, size=11, font="Helvetica", colour=INK, gap=5, x=None, width=None):
        x = self.m if x is None else x
        width = width or self.w - x - self.m
        line = ""
        for word in value.split(" "):
            trial = f"{line} {word}".strip()
            if self.c.stringWidth(trial, font, size) > width and line:
                self._line(line, size, font, colour, x, gap)
                line = word
            else:
                line = trial
        self._line(line, size, font, colour, x, gap)
        return self

    def _line(self, line, size, font, colour, x, gap):
        self.y -= size
        self.c.setFillColor(colour)
        self.c.setFont(font, size)
        self.c.drawString(x, self.y, line)
        self.y -= gap

    def h1(self, value):
        self.text(value, 24, "Helvetica-Bold", gap=10)
        return self.space(8)

    def h2(self, value):
        self.space(10)
        return self.text(value, 14, "Helvetica-Bold", self.accent, gap=8)

    def p(self, value):
        return self.text(value).space(8)

    def bullets(self, *values):
        for value in values:
            self.c.setFillColor(self.accent)
            self.c.circle(self.m + 4, self.y - 8, 2.2, stroke=0, fill=1)
            self.text(value, x=self.m + 16).space(4)
        return self.space(6)

    def space(self, amount):
        self.y -= amount
        return self

    def table(self, rows, widths, size=10):
        for index, row in enumerate(rows):
            if index % 2 == 0 and index:
                self.c.setFillColor(HexColor("#f4f7f8"))
                self.c.rect(self.m, self.y - 20, sum(widths), 20, stroke=0, fill=1)
            x = self.m
            for column, cell in enumerate(row):
                self.c.setFillColor(self.accent if index == 0 else INK)
                self.c.setFont("Helvetica-Bold" if index == 0 else "Helvetica", size)
                last = column == len(row) - 1 and column > 0
                if last:
                    self.c.drawRightString(x + widths[column] - 6, self.y - 14, cell)
                else:
                    self.c.drawString(x + 6, self.y - 14, cell)
                x += widths[column]
            self.c.setStrokeColor(LINE)
            self.c.line(self.m, self.y - 20, self.m + sum(widths), self.y - 20)
            self.y -= 20
        return self.space(14)

    def next(self):
        self.footer()
        self.c.showPage()
        self.n += 1
        self.y = self.h - self.m
        return self

    def footer(self):
        self.c.setFont("Helvetica", 8)
        self.c.setFillColor(MUTED)
        self.c.drawString(self.m, 28, self.foot)
        self.c.drawRightString(self.w - self.m, 28, f"Page {self.n}")

    def save(self, footer=True):
        if footer:
            self.footer()
        self.c.save()


def harbour(c, x, y, w, h, labels=True):
    """The harbour from above: land, water, two piers, a ferry route and numbered stops."""
    c.saveState()
    clip = c.beginPath()
    clip.roundRect(x, y, w, h, 10)
    c.clipPath(clip, stroke=0)
    c.setFillColor(LAND)
    c.rect(x, y, w, h, stroke=0, fill=1)
    p = c.beginPath()
    p.moveTo(x, y + h * 0.18)
    p.curveTo(x + w * 0.25, y + h * 0.42, x + w * 0.32, y + h * 0.62, x + w * 0.55, y + h * 0.6)
    p.curveTo(x + w * 0.78, y + h * 0.58, x + w * 0.8, y + h * 0.82, x + w, y + h * 0.86)
    p.lineTo(x + w, y)
    p.lineTo(x, y)
    p.close()
    c.setFillColor(SEA)
    c.drawPath(p, stroke=0, fill=1)
    c.setStrokeColor(HexColor("#ffffff"))
    c.setLineWidth(7)
    for a, b, d, e in [(0.05, 0.6, 0.45, 0.95), (0.3, 0.72, 0.9, 0.98), (0.2, 1, 0.34, 0.6)]:
        c.line(x + w * a, y + h * b, x + w * d, y + h * e)
    c.setFillColor(HexColor("#b8a583"))
    for a, b, r in [(0.42, 0.61, -52), (0.66, 0.6, -64)]:
        c.saveState()
        c.translate(x + w * a, y + h * b)
        c.rotate(r)
        c.rect(0, -5, h * 0.3, 10, stroke=0, fill=1)
        c.restoreState()
    c.setStrokeColor(DEEP)
    c.setLineWidth(1.6)
    c.setDash(5, 4)
    route = c.beginPath()
    route.moveTo(x + w * 0.52, y + h * 0.34)
    route.curveTo(x + w * 0.6, y + h * 0.1, x + w * 0.8, y + h * 0.2, x + w * 0.96, y + h * 0.42)
    c.drawPath(route)
    c.setDash()
    stops = [(0.3, 0.68), (0.5, 0.36), (0.63, 0.68), (0.77, 0.36), (0.9, 0.5)]
    for n, (a, b) in enumerate(stops, 1):
        c.setFillColor(CORAL)
        c.circle(x + w * a, y + h * b, 9, stroke=0, fill=1)
        if labels:
            c.setFillColor(HexColor("#ffffff"))
            c.setFont("Helvetica-Bold", 9)
            c.drawCentredString(x + w * a, y + h * b - 3, str(n))
    c.restoreState()


def proposal():
    d = Page("harbour-map-proposal.pdf", "Harbour Map design proposal", "Northbank Studio")
    harbour(d.c, 0, H * 0.46, W, H * 0.54, labels=False)
    d.y = H * 0.4
    d.text("Harbour Map", 34, "Helvetica-Bold", gap=8)
    d.text("Design proposal for Open Data Works", 15, colour=MUTED, gap=22)
    d.p("A map that answers one question well: what can I do at the harbour today?")
    d.next()
    d.h1("What people told us")
    d.p(
        "We spent two mornings on the quay and spoke to 31 people: visitors, ferry passengers, "
        "boat owners and three members of the harbour office."
    )
    d.h2("Three things came up again and again")
    d.bullets(
        "The printed map is out of date before the season starts, and nobody knows who changes it.",
        "Ferry times live on a board that you can only read once you have walked to the pier.",
        "People with pushchairs and wheelchairs want to know about steps before they set off.",
    )
    d.h2("What we will make")
    d.p(
        "One page with one map. It opens where you are standing, shows what is open now, and "
        "works with one hand on a small phone in bright sun. The harbour office can correct a "
        "place in under a minute without calling us."
    )
    d.h2("What we will leave out")
    d.p("Accounts, reviews, and anything that needs an app to be installed.")
    d.next()
    d.h1("The map")
    harbour(d.c, d.m, d.y - 300, W - 2 * d.m, 300)
    d.y -= 316
    d.table(
        [
            ["Stop", "Place", "Step free"],
            ["1", "Harbour office and toilets", "Yes"],
            ["2", "West pier: ferries", "Yes"],
            ["3", "Fish market", "Yes, from Mill Lane"],
            ["4", "East pier: small boats", "No, 14 steps"],
            ["5", "Lighthouse steps", "No, 62 steps"],
        ],
        [50, 293, 140],
    )
    d.p("Colours are checked against direct sunlight and three kinds of colour blindness.")
    d.next()
    d.h1("Time and cost")
    d.c.setFont("Helvetica", 10)
    steps = [("Research", 0, 2), ("Design", 1, 4), ("Build", 3, 5), ("Test on the quay", 6, 2), ("Launch", 8, 1)]
    for i, (name, start, length) in enumerate(steps):
        y = d.y - 26 * i - 18
        d.c.setFillColor(INK)
        d.c.drawString(d.m, y + 4, name)
        d.c.setFillColor([SEA, SUN, DEEP, LEAF, CORAL][i])
        d.c.roundRect(d.m + 120 + start * 40, y, length * 40 - 4, 16, 4, stroke=0, fill=1)
    d.y -= 26 * len(steps) + 6
    d.c.setFillColor(MUTED)
    for week in range(9):
        d.c.drawString(d.m + 122 + week * 40, d.y - 4, f"W{week + 1}")
    d.space(30)
    d.table(
        [
            ["Work", "Days", "Cost"],
            ["Research and interviews", "4", "£1,800"],
            ["Design and accessibility review", "9", "£4,050"],
            ["Map build and data feed", "12", "£5,400"],
            ["Photography and illustration", "3", "£1,350"],
            ["Testing on the quay", "3", "£1,350"],
            ["Total", "31", "£13,950"],
        ],
        [283, 80, 120],
    )
    d.p("The harbour office owns the data and the design. Hosting is not included.")
    d.save()


def report():
    d = Page("studio-report.pdf", "Quarterly report", "Northbank Studio")
    d.h1("Quarterly report")
    d.p("Revenue grew 12 per cent on last quarter. Two projects finished early and one ran over by six days.")
    d.h2("Income by month")
    base = d.y - 190
    for i, (name, value) in enumerate([("Month 1", 118), ("Month 2", 131), ("Month 3", 164)]):
        x = d.m + 40 + i * 140
        d.c.setFillColor([SEA, SUN, DEEP][i])
        d.c.roundRect(x, base, 80, value, 5, stroke=0, fill=1)
        d.c.setFillColor(INK)
        d.c.setFont("Helvetica-Bold", 11)
        d.c.drawCentredString(x + 40, base + value + 6, f"£{value / 10:.1f}k")
        d.c.setFont("Helvetica", 10)
        d.c.drawCentredString(x + 40, base - 16, name)
    d.c.setStrokeColor(LINE)
    d.c.line(d.m, base, W - d.m, base)
    d.y = base - 40
    d.h2("Projects")
    d.table(
        [
            ["Project", "Client", "Days", "State"],
            ["Harbour Map", "Open Data Works", "31", "In testing"],
            ["Library signs", "Merewick Library", "9", "Finished"],
            ["Annual review", "Fernway Trust", "14", "Finished"],
            ["Bus stop posters", "Merewick Council", "6", "Waiting for sign-off"],
        ],
        [130, 140, 60, 153],
    )
    d.next()
    d.h1("What we learned")
    d.bullets(
        "Testing outdoors found problems that a week of desk review did not.",
        "Fixed prices worked for signs and posters, and did not work for research.",
        "Writing the hand-over notes as we went saved two days at the end of the library project.",
    )
    d.h2("Next quarter")
    d.bullets(
        "Launch the Harbour Map and write up what changed after a month of use.",
        "Take on one smaller project, so that there is time to look after the finished ones.",
        "Replace the two oldest laptops.",
    )
    d.save()


def lisbon():
    d = Page("lisbon-on-foot.pdf", "Lisbon on foot", "Maya Quill", accent=CORAL)
    d.h1("Lisbon on foot")
    d.p("Three walks that end near something good to eat. All of them have hills: bring shoes that grip on polished stone.")
    d.h2("Walk 1: Alfama, slowly")
    d.p("Start at the river and go up. Two hours with stops, or four if there is music.")
    top = d.y
    d.c.setStrokeColor(LINE)
    d.c.setFillColor(LAND)
    d.c.roundRect(d.m, top - 210, W - 2 * d.m, 210, 10, stroke=0, fill=1)
    d.c.setFillColor(SEA)
    d.c.rect(d.m, top - 210, W - 2 * d.m, 46, stroke=0, fill=1)
    pts = [(40, 60), (110, 92), (170, 84), (232, 130), (300, 150), (380, 176), (440, 158)]
    d.c.setStrokeColor(CORAL)
    d.c.setLineWidth(2.4)
    for a, b in zip(pts, pts[1:]):
        d.c.line(d.m + a[0], top - 210 + a[1], d.m + b[0], top - 210 + b[1])
    for (px, py), name in zip(pts, ["River steps", "", "Tile workshop", "", "Viewpoint", "", "Lunch"]):
        d.c.setFillColor(CORAL)
        d.c.circle(d.m + px, top - 210 + py, 5, stroke=0, fill=1)
        d.c.setFillColor(INK)
        d.c.setFont("Helvetica", 9)
        if name:
            d.c.drawCentredString(d.m + px, top - 210 + py - 16, name)
    d.y = top - 226
    d.bullets(
        "The steps by the river are the least crowded way in.",
        "Look up: the best tiles are on the second floor.",
        "The viewpoint kiosk takes cards. The one below it does not.",
    )
    d.next()
    d.h1("Two more walks")
    d.h2("Walk 2: the long way to the ferry")
    d.p("Flat for once. Follow the water west, cross on the small ferry at the end of the afternoon and watch the city from the other side.")
    d.h2("Walk 3: gardens and book shops")
    d.p("For the rainy morning. Three covered markets, two book shops with chairs, and a garden with a tree wide enough to wait under.")
    d.h2("Things to eat, in order")
    d.bullets("Custard tarts, warm, standing up", "Grilled sardines", "Clams with garlic", "Whatever the table next to you is having")
    d.h2("Useful words")
    d.table(
        [["English", "Portuguese"], ["Good morning", "Bom dia"], ["Thank you", "Obrigada / obrigado"], ["The bill, please", "A conta, por favor"], ["Excuse me", "Com licença"]],
        [240, 243],
    )
    d.save()


def itinerary():
    d = Page("flight-ex4q8r.pdf", "Itinerary EX4Q8R", "Example Air")
    d.c.setFillColor(DEEP)
    d.c.rect(0, H - 110, W, 110, stroke=0, fill=1)
    d.c.setFillColor(HexColor("#ffffff"))
    d.c.setFont("Helvetica-Bold", 22)
    d.c.drawString(d.m, H - 58, "Example Air")
    d.c.setFont("Helvetica", 11)
    d.c.drawString(d.m, H - 80, "Your itinerary")
    d.c.setFont("Helvetica-Bold", 18)
    d.c.drawRightString(W - d.m, H - 62, "EX4Q8R")
    d.y = H - 140
    for title, number, a, b, t1, t2 in [
        ("Friday, outbound", "EX204", "LHR", "LIS", "09:30", "12:15"),
        ("Monday, return", "EX205", "LIS", "LHR", "17:20", "20:00"),
    ]:
        d.h2(f"{title} · {number}")
        y = d.y - 34
        d.c.setFillColor(INK)
        d.c.setFont("Helvetica-Bold", 28)
        d.c.drawString(d.m, y, a)
        d.c.drawRightString(W - d.m, y, b)
        d.c.setStrokeColor(DEEP)
        d.c.setDash(3, 4)
        d.c.line(d.m + 90, y + 9, W - d.m - 90, y + 9)
        d.c.setDash()
        d.c.setFont("Helvetica", 12)
        d.c.setFillColor(MUTED)
        d.c.drawString(d.m, y - 20, t1)
        d.c.drawRightString(W - d.m, y - 20, t2)
        d.y = y - 40
    d.h2("Travellers")
    d.table(
        [["Name", "Seat out", "Seat back"], ["Alice Wilder", "14A", "9C"], ["Maya Quill", "14B", "9D"], ["Bob Meadow", "14C", "9E"]],
        [243, 120, 120],
    )
    d.p("One small bag each. Check in opens the day before you fly.")
    d.text("This is a sample document for a fictional airline.", 9, colour=MUTED)
    d.save()


def planting():
    d = Page("planting-guide.pdf", "Planting guide", "Little Lantern garden", accent=LEAF)
    d.h1("Planting guide")
    d.p("What goes where at Little Lantern, and when. Cross things out and write on it: a clean copy means nobody is using it.")
    beds = [("Bed 1", "Beans, peas", LEAF), ("Bed 2", "Tomatoes, basil", CORAL), ("Bed 3", "Onions, carrots", SUN), ("Bed 4", "Dahlias", HexColor("#c86b98")), ("Bed 5", "Salad", HexColor("#8fbf6a")), ("Bed 6", "Resting", LAND)]
    for i, (name, what, colour) in enumerate(beds):
        x = d.m + (i % 3) * 164
        y = d.y - 100 - (i // 3) * 112
        d.c.setFillColor(colour)
        d.c.roundRect(x, y, 152, 100, 8, stroke=0, fill=1)
        d.c.setFillColor(INK if colour in (SUN, LAND, beds[4][2]) else HexColor("#ffffff"))
        d.c.setFont("Helvetica-Bold", 13)
        d.c.drawString(x + 12, y + 74, name)
        d.c.setFont("Helvetica", 11)
        d.c.drawString(x + 12, y + 56, what)
    d.y -= 236
    d.h2("Before you plant")
    d.bullets("Water the hole, not the leaves.", "Two spades of compost for every tomato.", "Leave a hand's width between onions.", "Write the name on the stick, not on the packet.")
    d.next()
    d.h1("The year in the garden")
    d.table(
        [
            ["Season", "Sow", "Pick"],
            ["Early spring", "Peas, broad beans, onions", "Leeks, kale"],
            ["Late spring", "Tomatoes under glass, carrots", "Radishes, salad"],
            ["Summer", "Beans, more salad", "Peas, courgettes, berries"],
            ["Autumn", "Garlic, green manure", "Tomatoes, squash, dahlias"],
            ["Winter", "Nothing: mend the tools", "Leeks, sprouts"],
        ],
        [110, 190, 183],
    )
    d.h2("If something goes wrong")
    d.p("Slugs come from the hedge side, so check bed 5 first. If the tomatoes yellow from the bottom, they are thirsty. If they yellow from the top, tell Dana.")
    d.save()


def poster():
    d = Page("open-day-poster.pdf", "Open day poster", "Little Lantern garden", accent=LEAF)
    c = d.c
    c.setFillColor(HexColor("#fdf6e6"))
    c.rect(0, 0, W, H, stroke=0, fill=1)
    c.setFillColor(SUN)
    c.circle(W * 0.5, H * 0.56, 150, stroke=0, fill=1)
    c.setFillColor(LEAF)
    for i in range(9):
        x = 20 + i * 68
        c.setStrokeColor(LEAF)
        c.setLineWidth(5)
        c.line(x, 0, x, 210 + 40 * math.sin(i))
        for k in range(4):
            c.saveState()
            c.translate(x, 60 + k * 42)
            c.rotate(35 if k % 2 else 145)
            c.ellipse(0, -8, 44, 8, stroke=0, fill=1)
            c.restoreState()
    c.setFillColor(CORAL)
    for i in range(9):
        cx, cy = 20 + i * 68, 210 + 40 * math.sin(i)
        for k in range(8):
            a = k * math.pi / 4
            c.circle(cx + 14 * math.cos(a), cy + 14 * math.sin(a), 8, stroke=0, fill=1)
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 60)
    c.drawCentredString(W / 2, H - 120, "Open day")
    c.setFont("Helvetica", 20)
    c.drawCentredString(W / 2, H - 156, "Little Lantern community garden")
    c.setFont("Helvetica-Bold", 22)
    c.drawCentredString(W / 2, H * 0.57, "Saturday, 11 to 4")
    c.setFont("Helvetica", 15)
    c.drawCentredString(W / 2, H * 0.57 - 28, "Seed swap · soup · plant stall")
    c.drawCentredString(W / 2, H * 0.57 - 50, "Everyone welcome")
    d.save(footer=False)


def receipt(name, shop, title, rows, note):
    d = Page(name, title, shop, size=A6)
    d.text(shop, 15, "Helvetica-Bold", gap=4)
    d.text(title, 9, colour=MUTED, gap=12)
    total = 0
    for label, amount in rows:
        total += amount
        d.c.setFont("Helvetica", 9)
        d.c.setFillColor(INK)
        d.c.drawString(d.m, d.y - 9, label)
        d.c.drawRightString(d.w - d.m, d.y - 9, f"£{amount:.2f}")
        d.y -= 17
    d.c.setStrokeColor(INK)
    d.c.line(d.m, d.y, d.w - d.m, d.y)
    d.c.setFont("Helvetica-Bold", 12)
    d.c.drawString(d.m, d.y - 18, "Total")
    d.c.drawRightString(d.w - d.m, d.y - 18, f"£{total:.2f}")
    d.y -= 40
    d.text(note, 8, colour=MUTED)
    d.save(footer=False)


def insurance():
    d = Page("home-insurance.pdf", "Home insurance summary", "Example Mutual")
    d.h1("Home insurance summary")
    d.p("This page tells you what is covered. The full policy booklet has the detail, and is what counts.")
    d.table(
        [
            ["What is covered", "Up to"],
            ["Your belongings", "£35,000"],
            ["One item, such as a bicycle", "£1,500"],
            ["Things you take outside the home", "£3,000"],
            ["A place to stay if you can't live at home", "£7,000"],
            ["Damage to the landlord's fittings", "£5,000"],
        ],
        [343, 140],
    )
    d.h2("What is not covered")
    d.bullets("Wear and tear, and anything that breaks because it is old.", "Theft from an unlocked shed.", "Work equipment that belongs to someone else.")
    d.next()
    d.h1("If you need to claim")
    d.bullets("Take photos before you tidy up.", "Keep receipts for anything you have to replace straight away.", "Tell us within 30 days.")
    d.p("Policy number: EXAMPLE-0042. This is a sample document for a fictional insurer.")
    d.save()


def drawings():
    (OUT / "harbour-map-sketch.svg").write_text(
        """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600" font-family="Helvetica, Arial, sans-serif">
<rect width="960" height="600" fill="#f3ead7"/>
<path d="M0 490C240 350 300 230 520 240s250-120 440-150v510H0z" fill="#cfe6ec"/>
<g fill="none" stroke="#b7d6de" stroke-width="3"><path d="M90 540q40-18 80 0t80 0"/><path d="M620 470q40-18 80 0t80 0"/><path d="M420 520q30-14 60 0t60 0"/><path d="M760 330q30-14 60 0t60 0"/></g>
<g stroke="#fff" stroke-width="22" stroke-linecap="round"><path d="M40 250 430 30"/><path d="M280 170 880 20"/><path d="M190 10 330 250"/></g>
<g fill="#e3d3b4"><rect x="70" y="60" width="90" height="60" rx="6"/><rect x="250" y="40" width="70" height="46" rx="6"/><rect x="420" y="120" width="110" height="60" rx="6"/><rect x="600" y="110" width="80" height="50" rx="6"/><rect x="60" y="300" width="80" height="60" rx="6"/></g>
<g fill="#7fa66f"><circle cx="370" cy="100" r="16"/><circle cx="392" cy="116" r="12"/><circle cx="740" cy="84" r="16"/><circle cx="190" cy="330" r="18"/><circle cx="214" cy="346" r="12"/></g>
<g fill="#b8a583"><path d="m400 262 18-12 110 170-18 12z"/><path d="m640 230 20-10 90 190-20 10z"/></g>
<path d="M530 430c60 120 220 90 400-60" fill="none" stroke="#0b6175" stroke-width="4" stroke-dasharray="14 10"/>
<path d="m690 508 46-6-8 18h-30z" fill="#0b6175"/><path d="M710 500v-34l22 30z" fill="#fff"/>
<g fill="#e2694b"><circle cx="300" cy="215" r="20"/><circle cx="500" cy="395" r="20"/><circle cx="600" cy="200" r="20"/><circle cx="738" cy="392" r="20"/><circle cx="880" cy="120" r="20"/></g>
<g fill="#fff" font-size="20" font-weight="700" text-anchor="middle"><text x="300" y="222">1</text><text x="500" y="402">2</text><text x="600" y="207">3</text><text x="738" y="399">4</text><text x="880" y="127">5</text></g>
<g fill="#16212b" font-size="19"><text x="330" y="205">Harbour office</text><text x="380" y="450">West pier</text><text x="630" y="190">Fish market</text><text x="765" y="420">East pier</text><text x="800" y="170">Lighthouse</text></g>
<text x="34" y="566" fill="#0b6175" font-size="30" font-weight="700">Harbour Map, sketch 3</text>
</svg>
""",
    )
    (OUT / "floor-plan.svg").write_text(
        """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560" font-family="Helvetica, Arial, sans-serif">
<rect width="800" height="560" fill="#fbfaf6"/>
<g fill="#fff" stroke="#16212b" stroke-width="8"><path d="M60 60h680v440H60z"/><path d="M380 60v190M380 330v170M60 300h200M340 300h40M560 60v170M560 230h40M680 230h60"/></g>
<g fill="none" stroke="#5b6b78" stroke-width="3"><path d="M260 300a80 80 0 0 1 80-80"/><path d="M380 330a80 80 0 0 0 80-80h-80"/><path d="M600 230a80 80 0 0 0 80 80"/></g>
<g fill="#cfe6ec"><rect x="90" y="90" width="150" height="70" rx="8"/><rect x="90" y="340" width="120" height="130" rx="8"/><rect x="600" y="80" width="110" height="60" rx="26"/><rect x="430" y="400" width="190" height="70" rx="10"/></g>
<g fill="#16212b" font-size="22"><text x="150" y="215">Kitchen</text><text x="225" y="420">Bedroom</text><text x="430" y="150">Hall</text><text x="600" y="190">Bathroom</text><text x="540" y="350">Living room</text></g>
<g fill="#5b6b78" font-size="16"><text x="150" y="240">3.2 × 2.4 m</text><text x="225" y="444">3.2 × 2.0 m</text><text x="540" y="374">3.6 × 2.6 m</text></g>
</svg>
""",
    )


def letter():
    doc = Document()
    doc.core_properties.author = "Alice Wilder"
    doc.core_properties.title = "Letter to volunteers"
    doc.add_heading("Thank you for helping at the open day", 1)
    doc.add_paragraph("Dear all,")
    doc.add_paragraph(
        "The garden looks better than it has in years, and that is your doing. Here is what to "
        "expect on Saturday. Please arrive by ten: the gate opens to visitors at eleven."
    )
    for line in [
        "Seed swap: Alex, by the greenhouse",
        "Soup: Dana and Carol, in the shed",
        "Plant stall: whoever is not holding a ladle",
    ]:
        doc.add_paragraph(line, style="List Bullet")
    doc.add_paragraph("There will be cake at four for everyone who stays to stack the chairs.")
    doc.add_paragraph("Alice")
    doc.save(OUT / "letter-to-volunteers.docx")


def media():
    run = lambda *args: subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)
    # Waves: two layers of filtered noise that swell at different speeds.
    run(
        "-f", "lavfi", "-i", "anoisesrc=c=brown:d=16:seed=7:a=0.9,lowpass=f=700,tremolo=f=0.12:d=0.85",
        "-f", "lavfi", "-i", "anoisesrc=c=pink:d=16:seed=3:a=0.35,bandpass=f=1800:w=900,tremolo=f=0.17:d=0.9",
        "-filter_complex", "amix=inputs=2,volume=2,afade=t=in:d=1,afade=t=out:st=14:d=2",
        "-ac", "1", "-ar", "32000", "-b:a", "40k", "-metadata", "title=Quay in the morning",
        "-metadata", "artist=Alice Wilder", "-fflags", "+bitexact", str(OUT / "quay-in-the-morning.mp3"),
    )
    zoom = "zoompan=z='1+0.0016*on':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*{y}':d=84:s=640x360:fps=24"
    run(
        "-i", str(PHOTOS / "gulls.jpg"), "-i", str(PHOTOS / "seal.jpg"),
        "-filter_complex",
        f"[0]scale=1600:900:force_original_aspect_ratio=increase,crop=1600:900,{zoom.format(y=0.4)}[a];"
        f"[1]scale=1600:900:force_original_aspect_ratio=increase,crop=1600:900,{zoom.format(y=0.6)}[b];"
        "[a][b]xfade=transition=fade:duration=0.6:offset=2.9,format=yuv420p[v]",
        "-map", "[v]", "-c:v", "libvpx-vp9", "-crf", "42", "-b:v", "0", "-row-mt", "1",
        "-fflags", "+bitexact", str(OUT / "harbour-clip.webm"),
    )


def archive():
    with zipfile.ZipFile(OUT / "poster-print-files.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in [
            ("Read me.txt", b"Print the poster on A3, matt, 170 gsm. The flyer is the same file at A5.\n"),
            ("Poster/Open day poster.pdf", (OUT / "open-day-poster.pdf").read_bytes()),
            ("Poster/Planting guide.pdf", (OUT / "planting-guide.pdf").read_bytes()),
            ("Photos/Dahlia.webp", (PHOTOS / "dahlia-thumb.webp").read_bytes()),
            ("Photos/Greenhouse.webp", (PHOTOS / "greenhouse-thumb.webp").read_bytes()),
        ]:
            info = zipfile.ZipInfo(name, (2026, 1, 1, 9, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, data)


if __name__ == "__main__":
    random.seed(1)
    OUT.mkdir(parents=True, exist_ok=True)
    proposal(); report(); lisbon(); itinerary(); planting(); poster(); insurance()
    receipt("receipt-train.pdf", "Example Rail", "London to Ghent, return, 2 adults", [("Outbound, 2 seats", 118.0), ("Return, 2 seats", 104.0), ("Seat choice", 6.0)], "Booking RAIL88. A sample receipt from a fictional company.")
    receipt("receipt-paint.pdf", "Mill Lane Hardware", "Till receipt", [("Masonry paint, 2.5 l", 28.5), ("Roller and tray", 9.25), ("Masking tape", 3.4), ("Sandpaper, mixed", 4.6)], "Bring this receipt to return anything unopened. A sample receipt from a fictional shop.")
    receipt("receipt-seeds.pdf", "Fernway Seeds", "Order for Little Lantern", [("Dahlia tubers, 12", 31.2), ("Broad beans, 500 g", 7.8), ("Tomato, three kinds", 8.97), ("Plant labels, 100", 4.5)], "Posted to the garden shed. A sample receipt from a fictional shop.")
    drawings(); letter(); media(); archive()
    for file in sorted(OUT.iterdir()):
        print(file.stat().st_size, file.name)

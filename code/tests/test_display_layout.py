"""Display commands: cameras and statistics are independent sections (Chatbot + statistiques without cameras)."""
from clawbot.commands import parse


def d(**kw):
    return {"cmd": "display", "cameras": None, "stats": None, "feeds": None, **kw}


def test_only_one_section_hides_the_other_and_never_brings_the_cameras():
    sc = ["S1"]
    expected = {
        "Affiche uniquement les statistiques": d(cameras=False, stats=True),
        "Affiche seulement les stats": d(cameras=False, stats=True),
        "Show only the stats": d(cameras=False, stats=True),
        "Masque tout sauf les statistiques": d(cameras=False, stats=True),
        "Affiche uniquement les caméras": d(cameras=True, stats=False),
        "Masque tout sauf les caméras": d(cameras=True, stats=False),
        "Affiche uniquement le chatbot": d(cameras=False, stats=False),
        "Masque tout sauf le chatbot": d(cameras=False, stats=False),
        # without « uniquement », the other section keeps its state (decided by the UI's central display state)
        "Affiche les statistiques": d(stats=True),
        "Affiche les caméras": d(cameras=True),
        "Masque les caméras": d(cameras=False),
        "Masque les statistiques": d(stats=False),
        "Affiche les caméras et les statistiques": d(cameras=True, stats=True),
    }
    for text, cmd in expected.items():
        assert parse(text, sc) == cmd, text
    assert parse("Affiche seulement la caméra pince", sc) == d(stats=False, feeds={"names": ["gripper"], "show": True})
    for mission in ("Dépose uniquement le cube bleu sur le plateau bleu", "Range seulement les cubes rouges"):
        assert parse(mission, sc) is None, mission

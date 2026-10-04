"""The Relay characters this repo runs. Each is its own Relay agent and its own process."""
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent


@dataclass(frozen=True)
class CallProfile:
    """What a character needs to take calls: a voice and the two clips its camera loops."""
    voice: str  # ElevenLabs voice ID; <env_prefix>ELEVENLABS_VOICE_ID overrides it
    talking: Path
    listening: Path
    stability: float  # 0 to 1: low is expressive and variable, high is steady and even
    # eleven_v4_turbo ignored this in testing (2026-10-03: the same sentence took 14.1 to
    # 14.2 s at 0.85, 0.95 and 1.2), so pace comes from the voice and the persona's phrasing.
    speed: float = 1.0


@dataclass(frozen=True)
class Character:
    key: str
    name: str
    handle: str  # the Relay handle its token must belong to
    env_prefix: str  # prefix of its own variables in .env, such as <prefix>RELAY_AGENT_TOKEN
    runtime: Path  # its lock, log, inbox and chat history
    aliases: tuple[str, ...]  # names that address it in a group chat, besides a mention
    greeting: str  # the cue for its first message to its owner
    calls: CallProfile | None = None  # None: text only, ringing calls are declined

    @property
    def token_env(self):
        return f'{self.env_prefix}RELAY_AGENT_TOKEN'

    @property
    def voice_env(self):
        return f'{self.env_prefix}ELEVENLABS_VOICE_ID'

    def persona(self):
        return (ROOT / 'personas' / f'{self.key}.txt').read_text()


GORDON = Character(
    key='gordon',
    name='Gordon Ramsay',
    handle='gordon_ramsay',
    env_prefix='',
    runtime=ROOT / '.runtime',  # predates the second character; his state stays where it is
    aliases=('gordon',),
    greeting=('Write your first greeting to the owner in two or three punchy sentences. '
              'Introduce yourself as their Gordon Ramsay AI chef character, say you are '
              'ready to chat, and invite them to bring a cooking question or a food-waste '
              'problem. Make it fiery and funny. No fake measurements or actions.'),
    calls=CallProfile(
        voice='JBFqnCBsd6RMkjVDRZzb',  # "George", a British premade voice on every plan
        talking=ROOT / 'output' / 'video' / 'talking-loop.mp4',
        listening=ROOT / 'output' / 'video' / 'listening-loop.mp4',
        stability=0.3,
        speed=1.1,
    ),
)

LEBRON = Character(
    key='lebron',
    name='Lebron',
    handle='lebron',
    env_prefix='LEBRON_',
    runtime=ROOT / '.runtime' / 'lebron',
    aliases=('lebron',),
    greeting=('Write your first greeting to the owner in two or three sentences. Introduce '
              'yourself as Lebron, their AI food waste consultant character for cafeterias, '
              'say you are ready to talk through a food waste problem, and work in one dad '
              'joke. No fake measurements or actions.'),
    calls=CallProfile(
        voice='cjVigY5qzO86Huf0OWal',  # "Eric", a smooth, trustworthy American premade voice
        talking=ROOT / 'output' / 'lebron' / 'video' / 'talking-loop.mp4',
        listening=ROOT / 'output' / 'lebron' / 'video' / 'listening-loop.mp4',
        stability=0.6,
    ),
)

CHARACTERS = {character.key: character for character in (GORDON, LEBRON)}

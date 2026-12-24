import { randomInt } from 'node:crypto';

// Short, everyday words a child can read and type. None can be put together into something rude.
const WORDS = `apple arrow baker banana basket beach bean bell bicycle bird blanket boat book bottle bread bridge brush bucket butter button cabbage camel candle carrot castle chair cherry circle clock cloud coconut
colour copper corn cotton crayon cup curtain desk dinner doctor dolphin donkey door dragon drum eagle egg elephant engine farmer feather fence finger fish flag flower forest garden garlic ginger giraffe glass
globe goat gold grape grass guitar hammer harbour hat hill honey horse island jacket jungle kettle key kite ladder lake lamp leaf lemon letter lion lizard lorry mango map market melon mirror monkey moon mountain
needle nest ocean onion orange paint paper parrot peanut pencil pepper piano pillow pineapple planet plate pocket potato pumpkin rabbit radio rain ribbon rice river road rocket roof sand school seed shell ship
silver sky soap spider spoon star stone sugar summer sun table teacher tiger tomato tower train tree trumpet turtle umbrella valley violin wagon water whale wheel window winter yellow zebra`.split(/\s+/);

/** Three words and two digits, such as mango-river-drum-47. Easy to copy from a slip of paper, and sign-in locks after ten wrong tries. */
export const newPupilPassword = () => {
  const words = new Set<string>();
  while (words.size < 3) words.add(WORDS[randomInt(WORDS.length)]!);
  return `${[...words].join('-')}-${randomInt(10, 100)}`;
};

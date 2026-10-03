"""Checks for the evaluation matcher, independent of the model's outputs."""
import unittest
from compare_food_checkpoints import score
from traycer_vision.schema import Detection

def box(cls, xy=(.1,.1,.4,.4), conf=.9):
    return Detection(cls=cls, conf=conf, bbox=list(xy), area_frac=(xy[2]-xy[0])*(xy[3]-xy[1]))

class ScoringTests(unittest.TestCase):
    def test_duplicate_and_wrong_class_are_false_positives(self):
        r=score([box('pasta'),box('pasta',conf=.8),box('rice'),box('plate')],[['pasta',100,100,400,400]])
        self.assertEqual((r['tp'],r['fp'],r['fn']),(1,2,0))
    def test_right_class_wrong_location_is_not_a_hit(self):
        r=score([box('bagel',(.6,.6,.9,.9))],[['bagel',100,100,400,400]])
        self.assertEqual((r['tp'],r['fp'],r['fn']),(0,1,1))
    def test_empty_control_and_one_to_one_matching(self):
        self.assertEqual(score([box('cup')],[])['fp'],0)
        r=score([box('rice')],[['rice',100,100,400,400],['rice',100,100,400,400]])
        self.assertEqual((r['tp'],r['fp'],r['fn']),(1,0,1))

if __name__=='__main__':unittest.main()

import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from ap import names


class T(unittest.TestCase):
    def test_inverted_the_moves_to_the_front(self):
        self.assertEqual(names.display_name(None, 'UNIVERSITY OF TEXAS M D ANDERSON CANCER CENTER,THE'),
                         'The University of Texas M D Anderson Cancer Center')
        self.assertEqual(names.display_name('Mercy Hospital, The', None), 'The Mercy Hospital')

    def test_hgi_name_wins_and_mixed_case_is_kept(self):
        self.assertEqual(names.display_name('IU Health North Hospital', 'INDIANA UNIVERSITY HEALTH NORTH'), 'IU Health North Hospital')
        self.assertEqual(names.display_name(None, 'THEODORE ROOSEVELT HOSPITAL'), 'Theodore Roosevelt Hospital')


if __name__ == '__main__':
    unittest.main()

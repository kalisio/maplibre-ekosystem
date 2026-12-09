// The Kazarr server and its JWT come from the environment variables
// VITE_KAZARR_URL and VITE_KAZARR_TOKEN, defined when the dev server starts (see README.md).
const kazarrUrl = (import.meta.env.VITE_KAZARR_URL || 'http://localhost:5000').replace('https', 'kazarr').replace('http', 'kazarr')

const dataLayers = {
  'default-geojson': {
    type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
    features: [
      {
        type: 'Feature',
        properties: {
          name: 'Saguenay (Arrondissement Latterière)'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -75.849253579389796,
            47.6434349837781
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Canton Tremblay'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -75.840218528338056,
            47.971115165183342
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: "Saint-Félix-d'Otis"
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -75.849253579389796,
            48.278693733790902
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'La Baie'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -74.792152606335762,
            47.649521925935176
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Saint-David-de-Falardeau'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -74.801187657387501,
            47.977163824275436
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Saint-Honoré-de-Chicoutimi'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -74.792152606335762,
            48.284706278302295
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Alma'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -75.298115465233423,
            47.6434349837781
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Jonquière'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -75.298115465233423,
            47.971115165183342
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Chicoutimi'
        },
        geometry: {
          type: 'Point',
          coordinates: [
            -75.289080414181669,
            48.284706278302295
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Roussel'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -74.317812426119204,
              48.287712285170407
            ],
            [
              -73.965445435101188,
              48.287712285170407
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'de la Grande-Décharge Sud'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -72.890274359943689,
              47.66777849648031
            ],
            [
              -73.03935270229745,
              47.552045722357249
            ],
            [
              -73.03483517677158,
              47.743778832463107
            ],
            [
              -72.750231068641639,
              47.749854072477497
            ],
            [
              -72.754748594167509,
              47.552045722357249
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'du Saguenay Ouest'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -73.007730023616347,
              48.07082744644633
            ],
            [
              -72.894791885469544,
              47.889388912080449
            ],
            [
              -72.727643441012276,
              48.082900678850329
            ],
            [
              -72.560494996555022,
              47.895447137861773
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Saint-Anicet'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -72.985142395986983,
              48.338787334581873
            ],
            [
              -72.980624870461128,
              48.161307640513321
            ],
            [
              -72.885756834417805,
              48.164320903012829
            ],
            [
              -72.894791885469544,
              48.338787334581873
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Saint-Remy-en-Bouzemont-Saint-Genest-et-Isson'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -73.459482576203527,
              47.53679865861892
            ],
            [
              -73.454965050677686,
              47.719470781160837
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Sainte-Geneviève'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -73.716981531178234,
              47.889388912080449
            ],
            [
              -73.423342371996569,
              48.091953743979651
            ],
            [
              -73.242641350961676,
              47.883329977544491
            ],
            [
              -73.685358852497131,
              47.862118125007399
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'de Lombard'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -73.631148546186679,
              48.323770568268507
            ],
            [
              -73.626631020660795,
              48.185408784389622
            ],
            [
              -73.55435061224685,
              48.188420630879783
            ],
            [
              -73.55435061224685,
              48.320766684325278
            ],
            [
              -73.473035152781165,
              48.317762623483489
            ],
            [
              -73.482070203832905,
              48.19745510840756
            ],
            [
              -73.400754744367205,
              48.206487993065075
            ],
            [
              -73.396237218841335,
              48.323770568268507
            ],
            [
              -73.301369182798027,
              48.317762623483489
            ],
            [
              -73.319439284901506,
              48.191432300378096
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'de la Grande-Baie Sud'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -74.439785615317746,
              47.564240180362376
            ],
            [
              -74.227461915601779,
              47.716431476953346
            ],
            [
              -74.055795945618627,
              47.552045722357249
            ],
            [
              -73.879612450109633,
              47.710352336655504
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'de Tadoussac'
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [
              -74.313294900593348,
              48.091953743979651
            ],
            [
              -74.313294900593348,
              47.880300244488787
            ],
            [
              -73.974480486152942,
              47.877270334238752
            ],
            [
              -73.978998011678812,
              48.076864416783366
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Parc de la Colline'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -72.357206347890767,
                47.72858763003908
              ],
              [
                -71.86027854004486,
                47.527648291638172
              ],
              [
                -72.37075892446839,
                47.539848426151735
              ],
              [
                -72.357206347890767,
                47.72858763003908
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Centre Paul-Étienne Simard'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -72.357206347890767,
                48.013440900213297
              ],
              [
                -72.239750684218109,
                48.013440900213297
              ],
              [
                -72.253303260795718,
                47.856056000888501
              ],
              [
                -72.027426984502114,
                47.856056000888501
              ],
              [
                -72.036462035553868,
                48.013440900213297
              ],
              [
                -71.905453795303586,
                48.01646283861713
              ],
              [
                -71.891901218725963,
                47.801464984333364
              ],
              [
                -72.361723873416651,
                47.810567474765456
              ],
              [
                -72.357206347890767,
                48.013440900213297
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Loisirs Rivière du Moulin'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -72.194575428959382,
                48.33278115872843
              ],
              [
                -72.018391933450374,
                48.33278115872843
              ],
              [
                -71.846725963467236,
                48.251628525276693
              ],
              [
                -71.950629050562299,
                48.107038644740094
              ],
              [
                -72.203610480011122,
                48.107038644740094
              ],
              [
                -72.397864077623623,
                48.221539261269051
              ],
              [
                -72.194575428959382,
                48.33278115872843
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: "L'Étoile-du-Nord"
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -71.589227008492543,
                47.649521925935176
              ],
              [
                -71.525981651130337,
                47.734664642855655
              ],
              [
                -71.48532392139748,
                47.649521925935169
              ],
              [
                -71.295587849310877,
                47.637347332276697
              ],
              [
                -71.462736293768117,
                47.585573652777313
              ],
              [
                -71.390455885354172,
                47.475766052599219
              ],
              [
                -71.535016702182091,
                47.552045722357242
              ],
              [
                -71.702165146639345,
                47.491030857179695
              ],
              [
                -71.616332161647762,
                47.591667334264848
              ],
              [
                -71.787998131630914,
                47.655608158761908
              ],
              [
                -71.589227008492543,
                47.649521925935176
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Loisirs Lavoie et St-Jean-Baptiste'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -71.729270299794578,
                48.010418784700107
              ],
              [
                -71.291070323784993,
                48.004374022337799
              ],
              [
                -71.291070323784993,
                47.777183877693901
              ],
              [
                -71.729270299794578,
                47.786290622064854
              ],
              [
                -71.729270299794578,
                48.010418784700107
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Loisirs Diamant'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -71.693130095587605,
                48.341790157179155
              ],
              [
                -71.286552798259123,
                48.344792802893032
              ],
              [
                -71.449183717190522,
                48.224548983994914
              ],
              [
                -71.277517747207369,
                48.070827446446337
              ],
              [
                -71.751857927423927,
                48.085918544287573
              ],
              [
                -71.507911549026844,
                48.21551928490868
              ],
              [
                -71.693130095587605,
                48.341790157179155
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Sydenham'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -71.051641470913779,
                47.710352336655504
              ],
              [
                -70.911598179611758,
                47.710352336655504
              ],
              [
                -70.925150756189367,
                47.619080121567436
              ],
              [
                -70.712827056473373,
                47.616034965734443
              ],
              [
                -70.721862107525112,
                47.448278226184989
              ],
              [
                -70.857387873301292,
                47.448278226184989
              ],
              [
                -70.852870347775408,
                47.552045722357249
              ],
              [
                -71.056158996439635,
                47.552045722357249
              ],
              [
                -71.051641470913779,
                47.710352336655504
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Saint-Luc'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -71.110369302750115,
                47.798430466372736
              ],
              [
                -70.902563128560018,
                47.983211774835986
              ],
              [
                -70.699274479895777,
                47.789325849015306
              ],
              [
                -71.110369302750115,
                47.798430466372736
              ]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        properties: {
          name: 'Loisirs du Fjord du Saguenay'
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [
                -70.988396113551573,
                48.32977780546792
              ],
              [
                -70.812212618042579,
                48.32977780546792
              ],
              [
                -70.807695092516681,
                48.209498600656133
              ],
              [
                -70.631511597007702,
                48.209498600656147
              ],
              [
                -70.636029122533571,
                48.079882636349602
              ],
              [
                -71.146509506957088,
                48.082900678850329
              ],
              [
                -71.151027032482972,
                48.212509031269981
              ],
              [
                -70.983878588025689,
                48.209498600656133
              ],
              [
                -70.988396113551573,
                48.32977780546792
              ]
            ]
          ]
        }
      }
    ]
  },
  'default-kml': `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>KML Samples</name>
    <open>1</open>
    <description>Unleash your creativity with the help of these examples!</description>
    <Style id="downArrowIcon">
      <IconStyle>
        <Icon>
          <href>http://maps.google.com/mapfiles/kml/pal4/icon28.png</href>
        </Icon>
      </IconStyle>
    </Style>
    <Style id="globeIcon">
      <IconStyle>
        <Icon>
          <href>http://maps.google.com/mapfiles/kml/pal3/icon19.png</href>
        </Icon>
      </IconStyle>
      <LineStyle>
        <width>2</width>
      </LineStyle>
    </Style>
    <Style id="transPurpleLineGreenPoly">
      <LineStyle>
        <color>7fff00ff</color>
        <width>4</width>
      </LineStyle>
      <PolyStyle>
        <color>7f00ff00</color>
      </PolyStyle>
    </Style>
    <Style id="yellowLineGreenPoly">
      <LineStyle>
        <color>7f00ffff</color>
        <width>4</width>
      </LineStyle>
      <PolyStyle>
        <color>7f00ff00</color>
      </PolyStyle>
    </Style>
    <Style id="thickBlackLine">
      <LineStyle>
        <color>87000000</color>
        <width>10</width>
      </LineStyle>
    </Style>
    <Style id="redLineBluePoly">
      <LineStyle>
        <color>ff0000ff</color>
      </LineStyle>
      <PolyStyle>
        <color>ffff0000</color>
      </PolyStyle>
    </Style>
    <Style id="blueLineRedPoly">
      <LineStyle>
        <color>ffff0000</color>
      </LineStyle>
      <PolyStyle>
        <color>ff0000ff</color>
      </PolyStyle>
    </Style>
    <Style id="transRedPoly">
      <LineStyle>
        <width>1.5</width>
      </LineStyle>
      <PolyStyle>
        <color>7d0000ff</color>
      </PolyStyle>
    </Style>
    <Style id="transBluePoly">
      <LineStyle>
        <width>1.5</width>
      </LineStyle>
      <PolyStyle>
        <color>7dff0000</color>
      </PolyStyle>
    </Style>
    <Style id="transGreenPoly">
      <LineStyle>
        <width>1.5</width>
      </LineStyle>
      <PolyStyle>
        <color>7d00ff00</color>
      </PolyStyle>
    </Style>
    <Style id="transYellowPoly">
      <LineStyle>
        <width>1.5</width>
      </LineStyle>
      <PolyStyle>
        <color>7d00ffff</color>
      </PolyStyle>
    </Style>
    <Style id="noDrivingDirections">
      <BalloonStyle>
        <text><![CDATA[
          <b>$[name]</b>
          <br /><br />
          $[description]
        ]]></text>
      </BalloonStyle>
    </Style>
    <Folder>
      <name>Placemarks</name>
      <description>These are just some of the different kinds of placemarks with
        which you can mark your favorite places</description>
      <LookAt>
        <longitude>-122.0839597145766</longitude>
        <latitude>37.42222904525232</latitude>
        <altitude>0</altitude>
        <heading>-148.4122922628044</heading>
        <tilt>40.5575073395506</tilt>
        <range>500.6566641072245</range>
      </LookAt>
      <Placemark>
        <name>Simple placemark</name>
        <description>Attached to the ground. Intelligently places itself at the
          height of the underlying terrain.</description>
        <Point>
          <coordinates>-122.0822035425683,37.42228990140251,0</coordinates>
        </Point>
      </Placemark>
      <Placemark>
        <name>Floating placemark</name>
        <visibility>0</visibility>
        <description>Floats a defined distance above the ground.</description>
        <LookAt>
          <longitude>-122.0839597145766</longitude>
          <latitude>37.42222904525232</latitude>
          <altitude>0</altitude>
          <heading>-148.4122922628044</heading>
          <tilt>40.5575073395506</tilt>
          <range>500.6566641072245</range>
        </LookAt>
        <styleUrl>#downArrowIcon</styleUrl>
        <Point>
          <altitudeMode>relativeToGround</altitudeMode>
          <coordinates>-122.084075,37.4220033612141,50</coordinates>
        </Point>
      </Placemark>
      <Placemark>
        <name>Extruded placemark</name>
        <visibility>0</visibility>
        <description>Tethered to the ground by a customizable
          &quot;tail&quot;</description>
        <LookAt>
          <longitude>-122.0845787421525</longitude>
          <latitude>37.42215078737763</latitude>
          <altitude>0</altitude>
          <heading>-148.4126684946234</heading>
          <tilt>40.55750733918048</tilt>
          <range>365.2646606980322</range>
        </LookAt>
        <styleUrl>#globeIcon</styleUrl>
        <Point>
          <extrude>1</extrude>
          <altitudeMode>relativeToGround</altitudeMode>
          <coordinates>-122.0857667006183,37.42156927867553,50</coordinates>
        </Point>
      </Placemark>
    </Folder>
    <Folder>
      <name>Styles and Markup</name>
      <visibility>0</visibility>
      <description>With KML it is easy to create rich, descriptive markup to
        annotate and enrich your placemarks</description>
      <LookAt>
        <longitude>-122.0845787422371</longitude>
        <latitude>37.42215078726837</latitude>
        <altitude>0</altitude>
        <heading>-148.4126777488172</heading>
        <tilt>40.55750733930874</tilt>
        <range>365.2646826292919</range>
      </LookAt>
      <styleUrl>#noDrivingDirections</styleUrl>
      <Document>
        <name>Highlighted Icon</name>
        <visibility>0</visibility>
        <description>Place your mouse over the icon to see it display the new
          icon</description>
        <LookAt>
          <longitude>-122.0856552124024</longitude>
          <latitude>37.4224281311035</latitude>
          <altitude>0</altitude>
          <heading>0</heading>
          <tilt>0</tilt>
          <range>265.8520424250024</range>
        </LookAt>
        <Style id="highlightPlacemark">
          <IconStyle>
            <Icon>
              <href>http://maps.google.com/mapfiles/kml/paddle/red-stars.png</href>
            </Icon>
          </IconStyle>
        </Style>
        <Style id="normalPlacemark">
          <IconStyle>
            <Icon>
              <href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href>
            </Icon>
          </IconStyle>
        </Style>
        <StyleMap id="exampleStyleMap">
          <Pair>
            <key>normal</key>
            <styleUrl>#normalPlacemark</styleUrl>
          </Pair>
          <Pair>
            <key>highlight</key>
            <styleUrl>#highlightPlacemark</styleUrl>
          </Pair>
        </StyleMap>
        <Placemark>
          <name>Roll over this icon</name>
          <visibility>0</visibility>
          <styleUrl>#exampleStyleMap</styleUrl>
          <Point>
            <coordinates>-122.0856545755255,37.42243077405461,0</coordinates>
          </Point>
        </Placemark>
      </Document>
      <Placemark>
        <name>Descriptive HTML</name>
        <visibility>0</visibility>
        <description><![CDATA[Click on the blue link!<br><br>
Placemark descriptions can be enriched by using many standard HTML tags.<br>
For example:
<hr>
Styles:<br>
<i>Italics</i>, 
<b>Bold</b>, 
<u>Underlined</u>, 
<s>Strike Out</s>, 
subscript<sub>subscript</sub>, 
superscript<sup>superscript</sup>, 
<big>Big</big>, 
<small>Small</small>, 
<tt>Typewriter</tt>, 
<em>Emphasized</em>, 
<strong>Strong</strong>, 
<code>Code</code>
<hr>
Fonts:<br> 
<font color="red">red by name</font>, 
<font color="#408010">leaf green by hexadecimal RGB</font>
<br>
<font size=1>size 1</font>, 
<font size=2>size 2</font>, 
<font size=3>size 3</font>, 
<font size=4>size 4</font>, 
<font size=5>size 5</font>, 
<font size=6>size 6</font>, 
<font size=7>size 7</font>
<br>
<font face=times>Times</font>, 
<font face=verdana>Verdana</font>, 
<font face=arial>Arial</font><br>
<hr>
Links: 
<br>
<a href="http://earth.google.com/">Google Earth!</a>
<br>
 or:  Check out our website at www.google.com
<hr>
Alignment:<br>
<p align=left>left</p>
<p align=center>center</p>
<p align=right>right</p>
<hr>
Ordered Lists:<br>
<ol><li>First</li><li>Second</li><li>Third</li></ol>
<ol type="a"><li>First</li><li>Second</li><li>Third</li></ol>
<ol type="A"><li>First</li><li>Second</li><li>Third</li></ol>
<hr>
Unordered Lists:<br>
<ul><li>A</li><li>B</li><li>C</li></ul>
<ul type="circle"><li>A</li><li>B</li><li>C</li></ul>
<ul type="square"><li>A</li><li>B</li><li>C</li></ul>
<hr>
Definitions:<br>
<dl>
<dt>Google:</dt><dd>The best thing since sliced bread</dd>
</dl>
<hr>
Centered:<br><center>
Time present and time past<br>
Are both perhaps present in time future,<br>
And time future contained in time past.<br>
If all time is eternally present<br>
All time is unredeemable.<br>
</center>
<hr>
Block Quote:
<br>
<blockquote>
We shall not cease from exploration<br>
And the end of all our exploring<br>
Will be to arrive where we started<br>
And know the place for the first time.<br>
<i>-- T.S. Eliot</i>
</blockquote>
<br>
<hr>
Headings:<br>
<h1>Header 1</h1>
<h2>Header 2</h2>
<h3>Header 3</h3>
<h3>Header 4</h4>
<h3>Header 5</h5>
<hr>
Images:<br>
<i>Remote image</i><br>
<img src="//developers.google.com/kml/documentation/images/googleSample.png"><br>
<i>Scaled image</i><br>
<img src="//developers.google.com/kml/documentation/images/googleSample.png" width=100><br>
<hr>
Simple Tables:<br>
<table border="1" padding="1">
<tr><td>1</td><td>2</td><td>3</td><td>4</td><td>5</td></tr>
<tr><td>a</td><td>b</td><td>c</td><td>d</td><td>e</td></tr>
</table>
<br>
[Did you notice that double-clicking on the placemark doesn't cause the viewer to take you anywhere? This is because it is possible to directly author a "placeless placemark". If you look at the code for this example, you will see that it has neither a point coordinate nor a LookAt element.]]]></description>
      </Placemark>
    </Folder>
    <Folder>
      <name>Ground Overlays</name>
      <visibility>0</visibility>
      <description>Examples of ground overlays</description>
      <GroundOverlay>
        <name>Large-scale overlay on terrain</name>
        <visibility>0</visibility>
        <description>Overlay shows Mount Etna erupting on July 13th, 2001.</description>
        <LookAt>
          <longitude>15.02468937557116</longitude>
          <latitude>37.67395167941667</latitude>
          <altitude>0</altitude>
          <heading>-16.5581842842829</heading>
          <tilt>58.31228652890705</tilt>
          <range>30350.36838438907</range>
        </LookAt>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/etna.jpg</href>
        </Icon>
        <LatLonBox>
          <north>37.91904192681665</north>
          <south>37.46543388598137</south>
          <east>15.35832653742206</east>
          <west>14.60128369746704</west>
          <rotation>-0.1556640799496235</rotation>
        </LatLonBox>
      </GroundOverlay>
    </Folder>
    <Folder>
      <name>Screen Overlays</name>
      <visibility>0</visibility>
      <description>Screen overlays have to be authored directly in KML. These
        examples illustrate absolute and dynamic positioning in screen space.</description>
      <ScreenOverlay>
        <name>Simple crosshairs</name>
        <visibility>0</visibility>
        <description>This screen overlay uses fractional positioning to put the
          image in the exact center of the screen</description>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/crosshairs.png</href>
        </Icon>
        <overlayXY x="0.5" y="0.5" xunits="fraction" yunits="fraction"/>
        <screenXY x="0.5" y="0.5" xunits="fraction" yunits="fraction"/>
        <rotationXY x="0.5" y="0.5" xunits="fraction" yunits="fraction"/>
        <size x="0" y="0" xunits="pixels" yunits="pixels"/>
      </ScreenOverlay>
      <ScreenOverlay>
        <name>Absolute Positioning: Top left</name>
        <visibility>0</visibility>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/top_left.jpg</href>
        </Icon>
        <overlayXY x="0" y="1" xunits="fraction" yunits="fraction"/>
        <screenXY x="0" y="1" xunits="fraction" yunits="fraction"/>
        <rotationXY x="0" y="0" xunits="fraction" yunits="fraction"/>
        <size x="0" y="0" xunits="fraction" yunits="fraction"/>
      </ScreenOverlay>
      <ScreenOverlay>
        <name>Absolute Positioning: Top right</name>
        <visibility>0</visibility>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/top_right.jpg</href>
        </Icon>
        <overlayXY x="1" y="1" xunits="fraction" yunits="fraction"/>
        <screenXY x="1" y="1" xunits="fraction" yunits="fraction"/>
        <rotationXY x="0" y="0" xunits="fraction" yunits="fraction"/>
        <size x="0" y="0" xunits="fraction" yunits="fraction"/>
      </ScreenOverlay>
      <ScreenOverlay>
        <name>Absolute Positioning: Bottom left</name>
        <visibility>0</visibility>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/bottom_left.jpg</href>
        </Icon>
        <overlayXY x="0" y="-1" xunits="fraction" yunits="fraction"/>
        <screenXY x="0" y="0" xunits="fraction" yunits="fraction"/>
        <rotationXY x="0" y="0" xunits="fraction" yunits="fraction"/>
        <size x="0" y="0" xunits="fraction" yunits="fraction"/>
      </ScreenOverlay>
      <ScreenOverlay>
        <name>Absolute Positioning: Bottom right</name>
        <visibility>0</visibility>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/bottom_right.jpg</href>
        </Icon>
        <overlayXY x="1" y="-1" xunits="fraction" yunits="fraction"/>
        <screenXY x="1" y="0" xunits="fraction" yunits="fraction"/>
        <rotationXY x="0" y="0" xunits="fraction" yunits="fraction"/>
        <size x="0" y="0" xunits="fraction" yunits="fraction"/>
      </ScreenOverlay>
      <ScreenOverlay>
        <name>Dynamic Positioning: Top of screen</name>
        <visibility>0</visibility>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/dynamic_screenoverlay.jpg</href>
        </Icon>
        <overlayXY x="0" y="1" xunits="fraction" yunits="fraction"/>
        <screenXY x="0" y="1" xunits="fraction" yunits="fraction"/>
        <rotationXY x="0" y="0" xunits="fraction" yunits="fraction"/>
        <size x="1" y="0.2" xunits="fraction" yunits="fraction"/>
      </ScreenOverlay>
      <ScreenOverlay>
        <name>Dynamic Positioning: Right of screen</name>
        <visibility>0</visibility>
        <Icon>
          <href>http://developers.google.com/kml/documentation/images/dynamic_right.jpg</href>
        </Icon>
        <overlayXY x="1" y="1" xunits="fraction" yunits="fraction"/>
        <screenXY x="1" y="1" xunits="fraction" yunits="fraction"/>
        <rotationXY x="0" y="0" xunits="fraction" yunits="fraction"/>
        <size x="0" y="1" xunits="fraction" yunits="fraction"/>
      </ScreenOverlay>
    </Folder>
    <Folder>
      <name>Paths</name>
      <visibility>0</visibility>
      <description>Examples of paths. Note that the tessellate tag is by default
        set to 0. If you want to create tessellated lines, they must be authored
        (or edited) directly in KML.</description>
      <Placemark>
        <name>Tessellated</name>
        <visibility>0</visibility>
        <description><![CDATA[If the <tessellate> tag has a value of 1, the line will contour to the underlying terrain]]></description>
        <LookAt>
          <longitude>-112.0822680013139</longitude>
          <latitude>36.09825589333556</latitude>
          <altitude>0</altitude>
          <heading>103.8120432044965</heading>
          <tilt>62.04855796276328</tilt>
          <range>2889.145007690472</range>
        </LookAt>
        <LineString>
          <tessellate>1</tessellate>
          <coordinates> -112.0814237830345,36.10677870477137,0
            -112.0870267752693,36.0905099328766,0 </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>Untessellated</name>
        <visibility>0</visibility>
        <description><![CDATA[If the <tessellate> tag has a value of 0, the line follow a simple straight-line path from point to point]]></description>
        <LookAt>
          <longitude>-112.0822680013139</longitude>
          <latitude>36.09825589333556</latitude>
          <altitude>0</altitude>
          <heading>103.8120432044965</heading>
          <tilt>62.04855796276328</tilt>
          <range>2889.145007690472</range>
        </LookAt>
        <LineString>
          <tessellate>0</tessellate>
          <coordinates> -112.080622229595,36.10673460007995,0
            -112.085242575315,36.09049598612422,0 </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>Absolute</name>
        <visibility>0</visibility>
        <description>Transparent purple line</description>
        <LookAt>
          <longitude>-112.2719329043177</longitude>
          <latitude>36.08890633450894</latitude>
          <altitude>0</altitude>
          <heading>-106.8161545998597</heading>
          <tilt>44.60763714063257</tilt>
          <range>2569.386744398339</range>
        </LookAt>
        <styleUrl>#transPurpleLineGreenPoly</styleUrl>
        <LineString>
          <tessellate>1</tessellate>
          <altitudeMode>absolute</altitudeMode>
          <coordinates> -112.265654928602,36.09447672602546,2357
            -112.2660384528238,36.09342608838671,2357
            -112.2668139013453,36.09251058776881,2357
            -112.2677826834445,36.09189827357996,2357
            -112.2688557510952,36.0913137941187,2357
            -112.2694810717219,36.0903677207521,2357
            -112.2695268555611,36.08932171487285,2357
            -112.2690144567276,36.08850916060472,2357
            -112.2681528815339,36.08753813597956,2357
            -112.2670588176031,36.08682685262568,2357
            -112.2657374587321,36.08646312301303,2357 </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>Absolute Extruded</name>
        <visibility>0</visibility>
        <description>Transparent green wall with yellow outlines</description>
        <LookAt>
          <longitude>-112.2643334742529</longitude>
          <latitude>36.08563154742419</latitude>
          <altitude>0</altitude>
          <heading>-125.7518698668815</heading>
          <tilt>44.61038665812578</tilt>
          <range>4451.842204068102</range>
        </LookAt>
        <styleUrl>#yellowLineGreenPoly</styleUrl>
        <LineString>
          <extrude>1</extrude>
          <tessellate>1</tessellate>
          <altitudeMode>absolute</altitudeMode>
          <coordinates> -112.2550785337791,36.07954952145647,2357
            -112.2549277039738,36.08117083492122,2357
            -112.2552505069063,36.08260761307279,2357
            -112.2564540158376,36.08395660588506,2357
            -112.2580238976449,36.08511401044813,2357
            -112.2595218489022,36.08584355239394,2357
            -112.2608216347552,36.08612634548589,2357
            -112.262073428656,36.08626019085147,2357
            -112.2633204928495,36.08621519860091,2357
            -112.2644963846444,36.08627897945274,2357
            -112.2656969554589,36.08649599090644,2357 </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>Relative</name>
        <visibility>0</visibility>
        <description>Black line (10 pixels wide), height tracks terrain</description>
        <LookAt>
          <longitude>-112.2580438551384</longitude>
          <latitude>36.1072674824385</latitude>
          <altitude>0</altitude>
          <heading>4.947421249553717</heading>
          <tilt>44.61324882043339</tilt>
          <range>2927.61105910266</range>
        </LookAt>
        <styleUrl>#thickBlackLine</styleUrl>
        <LineString>
          <tessellate>1</tessellate>
          <altitudeMode>relativeToGround</altitudeMode>
          <coordinates> -112.2532845153347,36.09886943729116,645
            -112.2540466121145,36.09919570465255,645
            -112.254734666947,36.09984998366178,645
            -112.255493345654,36.10051310621746,645
            -112.2563157098468,36.10108441943419,645
            -112.2568033076439,36.10159722088088,645
            -112.257494011321,36.10204323542867,645
            -112.2584106072308,36.10229131995655,645
            -112.2596588987972,36.10240001286358,645
            -112.2610581199487,36.10213176873407,645
            -112.2626285262793,36.10157011437219,645 </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>Relative Extruded</name>
        <visibility>0</visibility>
        <description>Opaque blue walls with red outline, height tracks terrain</description>
        <LookAt>
          <longitude>-112.2683594333433</longitude>
          <latitude>36.09884362144909</latitude>
          <altitude>0</altitude>
          <heading>-72.24271551768405</heading>
          <tilt>44.60855445139561</tilt>
          <range>2184.193522571467</range>
        </LookAt>
        <styleUrl>#redLineBluePoly</styleUrl>
        <LineString>
          <extrude>1</extrude>
          <tessellate>1</tessellate>
          <altitudeMode>relativeToGround</altitudeMode>
          <coordinates> -112.2656634181359,36.09445214722695,630
            -112.2652238941097,36.09520916122063,630
            -112.2645079986395,36.09580763864907,630
            -112.2638827428817,36.09628572284063,630
            -112.2635746835406,36.09679275951239,630
            -112.2635711822407,36.09740038871899,630
            -112.2640296531825,36.09804913435539,630
            -112.264327720538,36.09880337400301,630
            -112.2642436562271,36.09963644790288,630
            -112.2639148687042,36.10055381117246,630
            -112.2626894973474,36.10149062823369,630 </coordinates>
        </LineString>
      </Placemark>
    </Folder>
    <Folder>
      <name>Polygons</name>
      <visibility>0</visibility>
      <description>Examples of polygon shapes</description>
      <Folder>
        <name>Google Campus</name>
        <visibility>0</visibility>
        <description>A collection showing how easy it is to create 3-dimensional
          buildings</description>
        <LookAt>
          <longitude>-122.084120030116</longitude>
          <latitude>37.42174011925477</latitude>
          <altitude>0</altitude>
          <heading>-34.82469740081282</heading>
          <tilt>53.454348562403</tilt>
          <range>276.7870053764046</range>
        </LookAt>
        <Placemark>
          <name>Building 40</name>
          <visibility>0</visibility>
          <styleUrl>#transRedPoly</styleUrl>
          <Polygon>
            <extrude>1</extrude>
            <altitudeMode>relativeToGround</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -122.0848938459612,37.42257124044786,17
                  -122.0849580979198,37.42211922626856,17
                  -122.0847469573047,37.42207183952619,17
                  -122.0845725380962,37.42209006729676,17
                  -122.0845954886723,37.42215932700895,17
                  -122.0838521118269,37.42227278564371,17
                  -122.083792243335,37.42203539112084,17
                  -122.0835076656616,37.42209006957106,17
                  -122.0834709464152,37.42200987395161,17
                  -122.0831221085748,37.4221046494946,17
                  -122.0829247374572,37.42226503990386,17
                  -122.0829339169385,37.42231242843094,17
                  -122.0833837359737,37.42225046087618,17
                  -122.0833607854248,37.42234159228745,17
                  -122.0834204551642,37.42237075460644,17
                  -122.083659133885,37.42251292011001,17
                  -122.0839758438952,37.42265873093781,17
                  -122.0842374743331,37.42265143972521,17
                  -122.0845036949503,37.4226514386435,17
                  -122.0848020460801,37.42261133916315,17
                  -122.0847882750515,37.42256395055121,17
                  -122.0848938459612,37.42257124044786,17 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
        <Placemark>
          <name>Building 41</name>
          <visibility>0</visibility>
          <styleUrl>#transBluePoly</styleUrl>
          <Polygon>
            <extrude>1</extrude>
            <altitudeMode>relativeToGround</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -122.0857412771483,37.42227033155257,17
                  -122.0858169768481,37.42231408832346,17
                  -122.085852582875,37.42230337469744,17
                  -122.0858799945639,37.42225686138789,17
                  -122.0858860101409,37.4222311076138,17
                  -122.0858069157288,37.42220250173855,17
                  -122.0858379542653,37.42214027058678,17
                  -122.0856732640519,37.42208690214408,17
                  -122.0856022926407,37.42214885429042,17
                  -122.0855902778436,37.422128290487,17
                  -122.0855841672237,37.42208171967246,17
                  -122.0854852065741,37.42210455874995,17
                  -122.0855067264352,37.42214267949824,17
                  -122.0854430712915,37.42212783846172,17
                  -122.0850990714904,37.42251282407603,17
                  -122.0856769818632,37.42281815323651,17
                  -122.0860162273783,37.42244918858722,17
                  -122.0857260327004,37.42229239604253,17
                  -122.0857412771483,37.42227033155257,17 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
        <Placemark>
          <name>Building 42</name>
          <visibility>0</visibility>
          <styleUrl>#transGreenPoly</styleUrl>
          <Polygon>
            <extrude>1</extrude>
            <altitudeMode>relativeToGround</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -122.0857862287242,37.42136208886969,25
                  -122.0857312990603,37.42136935989481,25
                  -122.0857312992918,37.42140934910903,25
                  -122.0856077073679,37.42138390166565,25
                  -122.0855802426516,37.42137299550869,25
                  -122.0852186221971,37.42137299504316,25
                  -122.0852277765639,37.42161656508265,25
                  -122.0852598189347,37.42160565894403,25
                  -122.0852598185499,37.42168200156,25
                  -122.0852369311478,37.42170017860346,25
                  -122.0852643957828,37.42176197982575,25
                  -122.0853239032746,37.42176198013907,25
                  -122.0853559454324,37.421852864452,25
                  -122.0854108752463,37.42188921823734,25
                  -122.0854795379357,37.42189285337048,25
                  -122.0855436229819,37.42188921797546,25
                  -122.0856260178042,37.42186013499926,25
                  -122.085937287963,37.42186013453605,25
                  -122.0859428718666,37.42160898590042,25
                  -122.0859655469861,37.42157992759144,25
                  -122.0858640462341,37.42147115002957,25
                  -122.0858548911215,37.42140571326184,25
                  -122.0858091162768,37.4214057134039,25
                  -122.0857862287242,37.42136208886969,25 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
        <Placemark>
          <name>Building 43</name>
          <visibility>0</visibility>
          <styleUrl>#transYellowPoly</styleUrl>
          <Polygon>
            <extrude>1</extrude>
            <altitudeMode>relativeToGround</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -122.0844371128284,37.42177253003091,19
                  -122.0845118855746,37.42191111542896,19
                  -122.0850470999805,37.42178755121535,19
                  -122.0850719913391,37.42143663023161,19
                  -122.084916406232,37.42137237822116,19
                  -122.0842193868167,37.42137237801626,19
                  -122.08421938659,37.42147617161496,19
                  -122.0838086419991,37.4214613409357,19
                  -122.0837899728564,37.42131306410796,19
                  -122.0832796534698,37.42129328840593,19
                  -122.0832609819207,37.42139213944298,19
                  -122.0829373621737,37.42137236399876,19
                  -122.0829062425667,37.42151569778871,19
                  -122.0828502269665,37.42176282576465,19
                  -122.0829435788635,37.42176776969635,19
                  -122.083217411188,37.42179248552686,19
                  -122.0835970430103,37.4217480074456,19
                  -122.0839455556771,37.42169364237603,19
                  -122.0840077894637,37.42176283815853,19
                  -122.084113587521,37.42174801104392,19
                  -122.0840762473784,37.42171341292375,19
                  -122.0841447047739,37.42167881534569,19
                  -122.084144704223,37.42181720660197,19
                  -122.0842503333074,37.4218170700446,19
                  -122.0844371128284,37.42177253003091,19 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
      </Folder>
      <Folder>
        <name>Extruded Polygon</name>
        <description>A simple way to model a building</description>
        <Placemark>
          <name>The Pentagon</name>
          <LookAt>
            <longitude>-77.05580139178142</longitude>
            <latitude>38.870832443487</latitude>
            <heading>59.88865561738225</heading>
            <tilt>48.09646074797388</tilt>
            <range>742.0552506670548</range>
          </LookAt>
          <Polygon>
            <extrude>1</extrude>
            <altitudeMode>relativeToGround</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -77.05788457660967,38.87253259892824,100
                  -77.05465973756702,38.87291016281703,100
                  -77.05315536854791,38.87053267794386,100
                  -77.05552622493516,38.868757801256,100
                  -77.05844056290393,38.86996206506943,100
                  -77.05788457660967,38.87253259892824,100 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
            <innerBoundaryIs>
              <LinearRing>
                <coordinates> -77.05668055019126,38.87154239798456,100
                  -77.05542625960818,38.87167890344077,100
                  -77.05485125901024,38.87076535397792,100
                  -77.05577677433152,38.87008686581446,100
                  -77.05691162017543,38.87054446963351,100
                  -77.05668055019126,38.87154239798456,100 </coordinates>
              </LinearRing>
            </innerBoundaryIs>
          </Polygon>
        </Placemark>
      </Folder>
      <Folder>
        <name>Absolute and Relative</name>
        <visibility>0</visibility>
        <description>Four structures whose roofs meet exactly. Turn on/off
          terrain to see the difference between relative and absolute
          positioning.</description>
        <LookAt>
          <longitude>-112.3348969157552</longitude>
          <latitude>36.14845533214919</latitude>
          <altitude>0</altitude>
          <heading>-86.91235037566909</heading>
          <tilt>49.30695423894192</tilt>
          <range>990.6761201087104</range>
        </LookAt>
        <Placemark>
          <name>Absolute</name>
          <visibility>0</visibility>
          <styleUrl>#transBluePoly</styleUrl>
          <Polygon>
            <tessellate>1</tessellate>
            <altitudeMode>absolute</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -112.3372510731295,36.14888505105317,1784
                  -112.3356128688403,36.14781540589019,1784
                  -112.3368169371048,36.14658677734382,1784
                  -112.3384408457543,36.14762778914076,1784
                  -112.3372510731295,36.14888505105317,1784 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
        <Placemark>
          <name>Absolute Extruded</name>
          <visibility>0</visibility>
          <styleUrl>#transRedPoly</styleUrl>
          <Polygon>
            <extrude>1</extrude>
            <tessellate>1</tessellate>
            <altitudeMode>absolute</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -112.3396586818843,36.14637618647505,1784
                  -112.3380597654315,36.14531751871353,1784
                  -112.3368254237788,36.14659596244607,1784
                  -112.3384555043203,36.14762621763982,1784
                  -112.3396586818843,36.14637618647505,1784 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
        <Placemark>
          <name>Relative</name>
          <visibility>0</visibility>
          <LookAt>
            <longitude>-112.3350152490417</longitude>
            <latitude>36.14943123077423</latitude>
            <altitude>0</altitude>
            <heading>-118.9214100848499</heading>
            <tilt>37.92486261093203</tilt>
            <range>345.5169113679813</range>
          </LookAt>
          <styleUrl>#transGreenPoly</styleUrl>
          <Polygon>
            <tessellate>1</tessellate>
            <altitudeMode>relativeToGround</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -112.3349463145932,36.14988705767721,100
                  -112.3354019540677,36.14941108398372,100
                  -112.3344428289146,36.14878490381308,100
                  -112.3331289492913,36.14780840132443,100
                  -112.3317019516947,36.14680755678357,100
                  -112.331131440106,36.1474173426228,100
                  -112.332616324338,36.14845453364654,100
                  -112.3339876620524,36.14926570522069,100
                  -112.3349463145932,36.14988705767721,100 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
        <Placemark>
          <name>Relative Extruded</name>
          <visibility>0</visibility>
          <LookAt>
            <longitude>-112.3351587892382</longitude>
            <latitude>36.14979247129029</latitude>
            <altitude>0</altitude>
            <heading>-55.42811560891606</heading>
            <tilt>56.10280503739589</tilt>
            <range>401.0997279712519</range>
          </LookAt>
          <styleUrl>#transYellowPoly</styleUrl>
          <Polygon>
            <extrude>1</extrude>
            <tessellate>1</tessellate>
            <altitudeMode>relativeToGround</altitudeMode>
            <outerBoundaryIs>
              <LinearRing>
                <coordinates> -112.3348783983763,36.1514008468736,100
                  -112.3372535345629,36.14888517553886,100
                  -112.3356068927954,36.14781612679284,100
                  -112.3350034807972,36.14846469024177,100
                  -112.3358353861232,36.1489624162954,100
                  -112.3345888301373,36.15026229372507,100
                  -112.3337937856278,36.14978096026463,100
                  -112.3331798208424,36.1504472788618,100
                  -112.3348783983763,36.1514008468736,100 </coordinates>
              </LinearRing>
            </outerBoundaryIs>
          </Polygon>
        </Placemark>
      </Folder>
    </Folder>
  </Document>
</kml>
`,
  clusters: {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-142.38, 64.12] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [45.12, -23.89] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [118.45, 31.02] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-73.19, -41.56] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [12.87, 55.43] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-105.62, 19.84] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [78.31, 22.15] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-38.91, -12.44] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [140.73, -35.28] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [28.45, -1.95] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-160.11, 21.31] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [103.82, 1.35] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-68.12, -16.50] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [37.61, 55.75] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [174.76, -36.84] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-3.70, 40.41] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [139.69, 35.68] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-58.38, -34.60] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.42, -33.92] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [77.20, 28.61] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-122.41, 37.77] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [55.27, 25.20] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-0.12, 51.50] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [151.20, -33.86] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-43.17, -22.90] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [31.23, 30.04] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [100.50, 13.75] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-99.13, 19.43] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [126.97, 37.56] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [2.35, 48.85] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-157.85, 21.30] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [73.04, 33.68] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-71.05, 42.36] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [106.84, -6.20] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [36.82, -1.29] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-70.66, -33.44] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [121.0, 14.59] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [19.04, 47.49] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-47.88, -15.79] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [13.40, 52.52] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-118.24, 34.05] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [80.27, 13.08] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-77.03, 38.90] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [104.92, 11.55] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [25.0, -25.74] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-79.38, 43.65] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [114.16, 22.27] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-64.0, -31.42] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [30.52, 50.45] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [144.96, -37.81] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-123.12, 49.28] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [51.38, 35.68] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-3.68, 12.1] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [106.62, 10.82] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [12.49, 41.90] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-74.00, 40.71] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [69.34, 41.29] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-0.09, 39.46] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [172.63, -43.53] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [32.85, 39.93] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-104.99, 39.73] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [104.06, 30.67] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-75.69, 45.42] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [21.01, 52.22] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [4.89, 52.37] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-84.38, 33.74] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [88.36, 22.57] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-77.04, -12.04] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [115.86, -31.95] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [38.74, 9.03] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-122.33, 47.60] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [101.68, 3.13] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-56.16, -34.90] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [24.93, 60.16] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [90.41, 23.81] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-93.26, 44.97] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [46.67, 24.71] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-73.56, 45.50] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [121.56, 25.03] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.06, 59.32] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-112.07, 33.44] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [69.21, 34.55] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-66.90, 10.48] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [10.75, 59.91] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [3.23, 6.52] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-87.62, 41.87] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [135.50, 34.69] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-74.07, 4.71] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [12.56, 55.67] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [35.21, 31.76] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-159.36, 22.09] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [73.85, 18.52] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-80.19, 25.76] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [108.20, 16.05] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [14.43, 50.07] },
        properties: { type: 'B' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-117.16, 32.71] },
        properties: { type: 'A' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [67.00, 24.86] },
        properties: { type: 'E' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-78.46, -0.18] },
        properties: { type: 'C' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [113.26, 23.12] },
        properties: { type: 'D' }
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [16.37, 48.20] },
        properties: { type: 'B' }
      }
    ]
  }
}

const yesterday = new Date()
yesterday.setDate(yesterday.getDate() - 1)
const datasetPath = 'isobaric/arpege/0.1/' + yesterday.getFullYear() + '/' + (yesterday.getMonth() + 1).toString().padStart(2, '0') + '/' + yesterday.getDate().toString().padStart(2, '0') + '/12:00:00Z'

// Filters of the style layers drawing one kind of geometry (a MapLibre line
// layer also outlines polygons, a circle layer also marks line vertices)
const points = ['==', ['geometry-type'], 'Point']
const lines = ['==', ['geometry-type'], 'LineString']
const polygons = ['==', ['geometry-type'], 'Polygon']

export const defaultLayers = [
  {
    id: 'demo-overlay',
    name: 'Base map',
    type: 'raster',
    source: {
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors'
    }
  },
  {
    // Vector tiles (MVT) from a TileJSON (see examples/maplibre-engine-martin for a Martin server)
    id: 'vector-tiles-countries',
    name: 'Countries (vector tiles)',
    type: 'vector-tiles',
    visible: false,
    source: {
      url: 'https://demotiles.maplibre.org/tiles/tiles.json',
      layer: 'countries',
      promoteId: 'fid'
    },
    style: [
      {
        type: 'fill',
        paint: {
          'fill-color': ['match', ['get', 'CONTINENT'], 'Europe', '#3498db', 'Africa', '#e67e22', 'Asia', '#e74c3c', 'North America', '#2ecc71', 'South America', '#9b59b6', 'Oceania', '#1abc9c', '#95a5a6'],
          'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.8, 0.4]
        }
      },
      { type: 'line', paint: { 'line-color': '#2c3e50', 'line-width': 0.5 } }
    ],
    filters: [
      { id: 'europe', name: 'Europe', expression: ['==', ['get', 'CONTINENT'], 'Europe'] },
      { id: 'others', name: 'Other continents', expression: ['!=', ['get', 'CONTINENT'], 'Europe'] }
    ],
    interaction: { popup: { title: 'NAME' } }
  },
  {
    id: 'default-geojson',
    name: 'GeoJSON',
    type: 'vector',
    source: { data: dataLayers['default-geojson'] },
    // Clickable, with a popup listing the feature properties
    interaction: { popup: { title: 'name' } },
    style: [
      { type: 'fill', filter: polygons, paint: { 'fill-color': 'green', 'fill-opacity': 0.5 } },
      { type: 'line', filter: polygons, paint: { 'line-color': 'black', 'line-width': 3 } },
      { type: 'line', filter: lines, paint: { 'line-color': 'blue', 'line-width': 5 } },
      // An image named after icon classes, made by the engine from the base map
      // sprite (`car-solid`), else from the icon font of the page; colored (SDF icon)
      { type: 'symbol', filter: points, layout: { 'icon-image': 'las la-car', 'icon-size': 1 }, paint: { 'icon-color': '#F05F40' } }
    ],
    filters: [
      { id: 'filter-1', name: 'Point', expression: ['==', ['get', 'name'], 'Saguenay (Arrondissement Latterière)'] },
      { id: 'filter-2', name: 'Line', expression: ['==', ['get', 'name'], 'de Lombard'] },
      { id: 'filter-3', name: 'Polygon', expression: ['==', ['get', 'name'], 'Loisirs du Fjord du Saguenay'] },
      { id: 'filter-4', name: 'Others', active: false, expression: ['all', ['!=', ['get', 'name'], 'Saguenay (Arrondissement Latterière)'], ['!=', ['get', 'name'], 'de Lombard'], ['!=', ['get', 'name'], 'Loisirs du Fjord du Saguenay']] }
    ]
  },
  {
    id: 'default-geojson-threejs',
    name: 'GeoJSON (Three.js)',
    type: 'vector',
    // Same data, drawn by the Three.js renderer instead of MapLibre, from the
    // same MapLibre style (constant and data-driven values, filters)
    renderer: 'threejs',
    visible: false,
    source: { data: dataLayers['default-geojson'] },
    style: [
      { type: 'fill', filter: polygons, paint: { 'fill-color': '#2a9d8f', 'fill-opacity': 0.6 } },
      { type: 'line', filter: polygons, paint: { 'line-color': '#264653' } },
      { type: 'line', filter: lines, paint: { 'line-color': '#1d3557' } },
      { type: 'circle', filter: points, paint: { 'circle-color': ['case', ['has', 'name'], '#e63946', '#457b9d'], 'circle-radius': 6 } }
    ]
  },
  {
    id: 'default-kml',
    name: 'KML',
    type: 'vector',
    source: { data: dataLayers['default-kml'], format: 'kml' },
    interaction: { popup: { title: 'name' } }
  },
  {
    id: 'kazarr-geojson',
    name: 'Kazarr (GeoJSON)',
    type: 'vector',
    visible: false,
    source: {
      url: `${kazarrUrl}/datasets/${datasetPath}`,
      options: {
        variable: 'temperature',
        level: 1000,
        latitude: { min: 41.333, max: 51.089 },
        longitude: { min: -5.142, max: 9.560 }
      }
    },
    // Reloaded from Kazarr on each time change
    time: {},
    style: [{
      type: 'circle',
      paint: {
        'circle-color': [
          'interpolate',
          ['linear'],
          ['get', 'temperature'],

          255, '#053061',
          273, '#4393c3',
          288, '#ffffbf',
          300, '#f46d43',
          311, '#a50026'
        ],

        'circle-radius': 6,
        'circle-stroke-width': 0,
        'circle-stroke-color': '#ffffff',
        'circle-opacity': 1
      }
    }]
  },
  {
    id: 'kazarr-mesh',
    name: 'Kazarr (mesh)',
    type: 'field',
    rendering: 'mesh',
    visible: false,
    source: {
      url: `${kazarrUrl}/datasets/${datasetPath}`,
      options: { variable: 'temperature', level: 1000 }
    },
    time: {},
    // Color ramp of the field value (['elevation']), relative: the stops are
    // positions in [0, 1] between the minimum and maximum of the data displayed
    style: [{
      type: 'color-relief',
      metadata: { domain: 'relative' },
      paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#2166ac', 0.5, '#f7f7f7', 1, '#b2182b'] }
    }]
  },
  {
    id: 'kazarr-tiled-mesh',
    name: 'Kazarr (tiled-mesh)',
    type: 'field',
    rendering: 'tiled-mesh',
    visible: false,
    source: {
      url: `${kazarrUrl}/datasets/${datasetPath}`,
      options: { variable: 'temperature', level: 1000 }
    },
    time: {},
    // Color ramp of the field value (['elevation']), sampled for the GPU,
    // relative to the range of the data displayed
    style: [{
      type: 'color-relief',
      metadata: { domain: 'relative' },
      paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#ac217e', 0.5, '#f47dff', 1, '#5318b2'] }
    }]
  },
  {
    id: 'kazarr-raster',
    name: 'Kazarr (client raster)',
    type: 'field',
    rendering: 'raster',
    visible: false,
    source: {
      url: `${kazarrUrl}/datasets/${datasetPath}`,
      options: { variable: 'temperature', level: 1000 }
    },
    time: {},
    // Relative to the range of the data displayed
    style: [{
      type: 'color-relief',
      metadata: { domain: 'relative' },
      paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#8fff0f', 0.5, '#ceecbc', 1, '#08440b'] }
    }]
  },
  {
    id: 'default-cluster',
    name: 'Cluster',
    type: 'vector',
    source: { data: dataLayers.clusters },
    // Clickable without popup: only the 'feature:click' event
    interaction: { clickable: true },
    cluster: {
      enabled: true,
      classField: 'type',
      shape: 'donut',
      radius: 100
    },
    // The individual points (the clusters are drawn by the engine)
    style: [{
      type: 'circle',
      paint: { 'circle-color': 'red', 'circle-opacity': 0.5, 'circle-radius': 10, 'circle-stroke-color': 'black', 'circle-stroke-width': 2 }
    }]
  },
  {
    id: 'default-point-cloud',
    name: 'Point Cloud (3D Tiles)',
    type: 'point-cloud',
    source: {
      url: 'https://raw.githubusercontent.com/iTowns/iTowns2-sample-data/master/pointclouds/pnts-sete-2021-0756_6256/tileset.json',
      format: '3d-tiles'
    }
  }
  // {
  //   id: 'default-point-cloud-las',
  //   name: 'Point Cloud (LAS)',
  //   type: 'point-cloud',
  //   source: { url: 'http://localhost:8080/data/Rem_Gorlice_2015_0101703.laz' }
  // },
]
